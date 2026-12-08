import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Limits for ephemeral nearby file relay
const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file
const MAX_TOTAL_CACHE_BYTES = 150 * 1024 * 1024; // 150 MB total in memory
const FILE_TTL_MS = 30 * 60 * 1000; // 30 minutes

interface StoredFile {
  id: string;
  name: string;
  size: number;
  buffer: Buffer;
  expiresAt: number;
}

interface DeviceInfo {
  id: string;
  name: string;
  color: string;
  deviceType: 'mobile' | 'tablet' | 'desktop';
}

interface RoomClient extends DeviceInfo {
  ws: WebSocket;
  roomId: string;
  joinedAt: number;
  isAlive: boolean;
}

const fileStore = new Map<string, StoredFile>();
let totalCachedBytes = 0;

const rooms = new Map<string, Map<string, RoomClient>>();

const expandIpv6 = (ip: string): string[] | null => {
  const withoutZone = ip.split('%')[0].toLowerCase();
  if (!withoutZone.includes(':')) return null;

  const halves = withoutZone.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];

  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && missing < 0) return null;

  const full = [
    ...left,
    ...Array.from({ length: Math.max(0, missing) }, () => '0'),
    ...right,
  ];

  if (full.length !== 8) return null;
  if (!full.every((part) => /^[0-9a-f]{1,4}$/.test(part))) return null;

  return full.map((part) => part.padStart(4, '0'));
};

const normalizeNetworkId = (rawIp: string): { ip: string; networkId: string; isIpv6: boolean } => {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');

  // Unwrap IPv4-mapped IPv6 addresses like ::ffff:203.0.113.5
  const mappedIpv4Match = cleaned.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  const effectiveIp = mappedIpv4Match ? mappedIpv4Match[1] : cleaned;

  if (effectiveIp === '::1' || effectiveIp === '127.0.0.1' || effectiveIp === 'localhost') {
    return { ip: effectiveIp, networkId: 'local-loopback', isIpv6: false };
  }

  // Standard IPv4: devices behind the same Wi-Fi router share the same public IPv4
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(effectiveIp)) {
    return { ip: effectiveIp, networkId: effectiveIp, isIpv6: false };
  }

  // IPv6: devices on the same Wi-Fi share the /64 prefix while having unique privacy host IDs
  const expanded = expandIpv6(effectiveIp);
  if (expanded) {
    const prefix64 = `${expanded.slice(0, 4).join(':')}::/64`;
    return { ip: effectiveIp, networkId: prefix64, isIpv6: true };
  }

  return { ip: effectiveIp || 'unknown', networkId: 'local-default', isIpv6: false };
};

const extractClientIp = (req: http.IncomingMessage): string => {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  } else if (Array.isArray(forwarded) && forwarded[0]) {
    const first = forwarded[0].split(',')[0]?.trim();
    if (first) return first;
  }

  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();

  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();

  return req.socket.remoteAddress || '127.0.0.1';
};

const sanitizeRoomId = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9._:-]/g, '-').slice(0, 80);
  return cleaned.length >= 2 ? cleaned : null;
};

const sanitizeString = (raw: unknown, maxLen: number, fallback = ''): string => {
  if (typeof raw !== 'string') return fallback;
  return raw.trim().slice(0, maxLen) || fallback;
};

const sanitizeColor = (raw: unknown): string => {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim();
  }
  return '#3b82f6';
};

const sanitizeDeviceType = (raw: unknown): 'mobile' | 'tablet' | 'desktop' => {
  if (raw === 'mobile' || raw === 'tablet' || raw === 'desktop') return raw;
  return 'desktop';
};

const isAllowedFileUrl = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const value = raw.trim();
  if (/^\/api\/nearby\/files\/[a-f0-9]{32}$/.test(value)) {
    return value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return value;
    }
  } catch {
    return undefined;
  }
  return undefined;
};

const sanitizeFileName = (raw: string): string => {
  const base = raw.split(/[/\\]/).pop() || 'shared-file';
  const cleaned = Array.from(base)
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('')
    .replace(/["<>|:*?]/g, '_')
    .trim();
  return cleaned.slice(0, 180) || 'shared-file';
};

const purgeExpiredFiles = () => {
  const now = Date.now();
  for (const [id, file] of fileStore) {
    if (file.expiresAt <= now) {
      fileStore.delete(id);
      totalCachedBytes = Math.max(0, totalCachedBytes - file.size);
    }
  }
};

const safeSend = (ws: WebSocket, payload: unknown) => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
};

const broadcastPresence = (roomId: string) => {
  const room = rooms.get(roomId);
  if (!room) return;

  const devices: DeviceInfo[] = Array.from(room.values()).map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    deviceType: c.deviceType,
  }));

  const payload = {
    type: 'presence:sync',
    roomId,
    devices,
  };

  for (const client of room.values()) {
    safeSend(client.ws, payload);
  }
};

const removeClientFromRoom = (client: RoomClient) => {
  const room = rooms.get(client.roomId);
  if (!room) return;

  const existing = room.get(client.id);
  // Only remove if this exact socket is still registered for this device ID
  if (existing && existing.ws === client.ws) {
    room.delete(client.id);
    if (room.size === 0) {
      rooms.delete(client.roomId);
    } else {
      broadcastPresence(client.roomId);
    }
  }
};

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  // Health & network identifier endpoint
  app.get('/api/network-id', (req, res) => {
    const rawIp = extractClientIp(req);
    const normalized = normalizeNetworkId(rawIp);
    res.setHeader('Cache-Control', 'no-store');
    res.json(normalized);
  });

  // Ephemeral file upload for nearby device sharing
  app.post(
    '/api/nearby/upload',
    express.raw({ type: '*/*', limit: `${MAX_FILE_BYTES}b` }),
    (req, res) => {
      purgeExpiredFiles();

      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'File payload is empty.' });
        return;
      }

      if (body.length > MAX_FILE_BYTES) {
        res.status(413).json({ error: 'File exceeds the 25 MB limit.' });
        return;
      }

      // Evict oldest files if total cache limit would be exceeded
      while (totalCachedBytes + body.length > MAX_TOTAL_CACHE_BYTES && fileStore.size > 0) {
        const oldestKey = fileStore.keys().next().value;
        if (!oldestKey) break;
        const oldest = fileStore.get(oldestKey);
        fileStore.delete(oldestKey);
        if (oldest) {
          totalCachedBytes = Math.max(0, totalCachedBytes - oldest.size);
        }
      }

      const rawHeaderName = typeof req.headers['x-file-name'] === 'string'
        ? req.headers['x-file-name']
        : 'shared-file';

      let decodedName = rawHeaderName;
      try {
        decodedName = decodeURIComponent(rawHeaderName);
      } catch {
        decodedName = rawHeaderName;
      }

      const safeName = sanitizeFileName(decodedName);
      const id = crypto.randomBytes(16).toString('hex');

      fileStore.set(id, {
        id,
        name: safeName,
        size: body.length,
        buffer: body,
        expiresAt: Date.now() + FILE_TTL_MS,
      });
      totalCachedBytes += body.length;

      res.json({
        url: `/api/nearby/files/${id}`,
        name: safeName,
        size: body.length,
        expiresInMinutes: 30,
      });
    },
  );

  // Download endpoint for ephemeral shared files
  app.get('/api/nearby/files/:id', (req, res) => {
    purgeExpiredFiles();
    const { id } = req.params;
    if (!/^[a-f0-9]{32}$/.test(id)) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }

    const stored = fileStore.get(id);
    if (!stored || stored.expiresAt <= Date.now()) {
      fileStore.delete(id);
      res.status(404).json({ error: 'File expired or not found.' });
      return;
    }

    const encodedFileName = encodeURIComponent(stored.name);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${stored.name.replace(/"/g, '_')}"; filename*=UTF-8''${encodedFileName}`,
    );
    res.setHeader('Content-Length', String(stored.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(stored.buffer);
  });

  const server = http.createServer(app);

  // Mount Vite middleware in dev, or serve static production build
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(request.url || '/', 'http://localhost').pathname;
    } catch {
      return;
    }

    if (pathname === '/ws/nearby') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (ws) => {
    let currentClient: RoomClient | null = null;

    ws.on('pong', () => {
      if (currentClient) {
        currentClient.isAlive = true;
      }
    });

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        if (currentClient) currentClient.isAlive = true;
        safeSend(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'join') {
        const roomId = sanitizeRoomId(msg.roomId);
        const device = (msg.device ?? {}) as Record<string, unknown>;
        const deviceId = sanitizeString(device.id, 64);

        if (!roomId || !deviceId) {
          safeSend(ws, { type: 'error', message: 'Invalid room or device identifier.' });
          return;
        }

        // Leave previous room if switching rooms
        if (currentClient) {
          removeClientFromRoom(currentClient);
          currentClient = null;
        }

        let room = rooms.get(roomId);
        if (!room) {
          room = new Map();
          rooms.set(roomId, room);
        }

        // Replace stale socket if same device reconnected before old socket closed
        const previous = room.get(deviceId);
        if (previous && previous.ws !== ws) {
          try {
            previous.ws.terminate();
          } catch {
            // ignore
          }
        }

        currentClient = {
          id: deviceId,
          name: sanitizeString(device.name, 48, 'Nearby Device'),
          color: sanitizeColor(device.color),
          deviceType: sanitizeDeviceType(device.deviceType),
          ws,
          roomId,
          joinedAt: Date.now(),
          isAlive: true,
        };

        room.set(deviceId, currentClient);
        broadcastPresence(roomId);
        return;
      }

      if (msg.type === 'leave') {
        if (currentClient) {
          removeClientFromRoom(currentClient);
          currentClient = null;
        }
        return;
      }

      if (msg.type === 'share:send') {
        if (!currentClient) return;
        const targetId = sanitizeString(msg.targetId, 64);
        const room = rooms.get(currentClient.roomId);
        const target = room?.get(targetId);

        if (!target || target.ws.readyState !== WebSocket.OPEN) {
          safeSend(ws, {
            type: 'share:ack',
            targetId,
            delivered: false,
            error: 'Device is no longer online.',
          });
          return;
        }

        const text = typeof msg.text === 'string' ? msg.text.slice(0, 20000) : '';
        const fileUrl = isAllowedFileUrl(msg.fileUrl);
        const fileName = typeof msg.fileName === 'string' ? sanitizeFileName(msg.fileName) : undefined;
        const fileSize = typeof msg.fileSize === 'number' && Number.isFinite(msg.fileSize) && msg.fileSize >= 0
          ? msg.fileSize
          : undefined;

        if (!text.trim() && !fileUrl) {
          return;
        }

        safeSend(target.ws, {
          type: 'share:receive',
          fromId: currentClient.id,
          fromName: currentClient.name,
          fromColor: currentClient.color,
          text,
          fileUrl,
          fileName,
          fileSize,
          timestamp: Date.now(),
        });

        safeSend(ws, {
          type: 'share:ack',
          targetId,
          delivered: true,
        });
      }
    });

    ws.on('close', () => {
      if (currentClient) {
        removeClientFromRoom(currentClient);
        currentClient = null;
      }
    });

    ws.on('error', () => {
      if (currentClient) {
        removeClientFromRoom(currentClient);
        currentClient = null;
      }
    });
  });

  // Periodic heartbeat & expired file cleanup
  const heartbeatInterval = setInterval(() => {
    purgeExpiredFiles();
    for (const room of rooms.values()) {
      for (const client of room.values()) {
        if (!client.isAlive) {
          try {
            client.ws.terminate();
          } catch {
            // ignore
          }
          removeClientFromRoom(client);
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {
          removeClientFromRoom(client);
        }
      }
    }
  }, 25_000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NexQR server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
