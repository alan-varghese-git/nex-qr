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
// Allow 2 minutes so backgrounded browser tabs or phones switching apps don't drop off radar
const CLIENT_STALE_MS = 120_000;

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

interface SharedMessage {
  messageId: string;
  fromId: string;
  fromName: string;
  fromColor: string;
  text: string;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  timestamp: number;
}

interface RoomClient extends DeviceInfo {
  sessionId: string;
  roomIds: Set<string>;
  joinedAt: number;
  lastSeen: number;
  ws?: WebSocket;
  isWsAlive?: boolean;
  sseRes?: express.Response;
  inbox: SharedMessage[];
}

const fileStore = new Map<string, StoredFile>();
let totalCachedBytes = 0;

// Authoritative registry:
// clientsById: deviceId -> RoomClient
// rooms: roomId -> Set<deviceId>
const clientsById = new Map<string, RoomClient>();
const rooms = new Map<string, Set<string>>();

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

  const mappedIpv4Match = cleaned.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  const effectiveIp = mappedIpv4Match ? mappedIpv4Match[1] : cleaned;

  if (effectiveIp === '::1' || effectiveIp === '127.0.0.1' || effectiveIp === 'localhost') {
    return { ip: effectiveIp, networkId: 'local-loopback', isIpv6: false };
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(effectiveIp)) {
    return { ip: effectiveIp, networkId: effectiveIp, isIpv6: false };
  }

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
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 80);
  return cleaned.length >= 2 ? cleaned : null;
};

const parseRoomIds = (rawRoomId: unknown, rawRoomIds: unknown): string[] => {
  const result = new Set<string>();
  const single = sanitizeRoomId(rawRoomId);
  if (single) result.add(single);
  if (Array.isArray(rawRoomIds)) {
    for (const item of rawRoomIds.slice(0, 6)) {
      const clean = sanitizeRoomId(item);
      if (clean) result.add(clean);
    }
  }
  return Array.from(result);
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

const safeWsSend = (ws: WebSocket | undefined, payload: unknown): boolean => {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
};

const safeSseSend = (res: express.Response | undefined, event: string, payload: unknown): boolean => {
  if (!res || res.writableEnded || res.destroyed) return false;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    return true;
  } catch {
    return false;
  }
};

const getDevicesForRoomIds = (roomIds: Iterable<string>): DeviceInfo[] => {
  const seen = new Map<string, DeviceInfo>();
  for (const roomId of roomIds) {
    const memberIds = rooms.get(roomId);
    if (!memberIds) continue;
    for (const id of memberIds) {
      if (seen.has(id)) continue;
      const client = clientsById.get(id);
      if (!client) continue;
      seen.set(id, {
        id: client.id,
        name: client.name,
        color: client.color,
        deviceType: client.deviceType,
      });
    }
  }
  return Array.from(seen.values());
};

const broadcastPresenceForRooms = (affectedRoomIds: Iterable<string>) => {
  const notifiedClients = new Set<string>();
  for (const roomId of affectedRoomIds) {
    const memberIds = rooms.get(roomId);
    if (!memberIds) continue;
    for (const id of memberIds) {
      if (notifiedClients.has(id)) continue;
      notifiedClients.add(id);
      const client = clientsById.get(id);
      if (!client) continue;
      const payload = {
        type: 'presence:sync',
        devices: getDevicesForRoomIds(client.roomIds),
      };
      safeWsSend(client.ws, payload);
      safeSseSend(client.sseRes, 'presence', payload);
    }
  }
};

const upsertClient = (
  roomIds: string[],
  device: DeviceInfo,
  sessionId: string,
  opts?: { ws?: WebSocket; sseRes?: express.Response },
): { client: RoomClient; affectedRooms: Set<string>; changed: boolean } => {
  const now = Date.now();
  const nextRoomSet = new Set(roomIds);
  const affectedRooms = new Set<string>(roomIds);
  const existing = clientsById.get(device.id);
  let changed = false;

  if (existing) {
    // Check if metadata or rooms changed
    if (
      existing.name !== device.name ||
      existing.color !== device.color ||
      existing.deviceType !== device.deviceType ||
      existing.roomIds.size !== nextRoomSet.size
    ) {
      changed = true;
    }

    for (const oldRoom of existing.roomIds) {
      affectedRooms.add(oldRoom);
      if (!nextRoomSet.has(oldRoom)) {
        changed = true;
        const memberIds = rooms.get(oldRoom);
        memberIds?.delete(device.id);
        if (memberIds && memberIds.size === 0) {
          rooms.delete(oldRoom);
        }
      }
    }

    for (const newRoom of nextRoomSet) {
      if (!existing.roomIds.has(newRoom)) {
        changed = true;
      }
      let memberIds = rooms.get(newRoom);
      if (!memberIds) {
        memberIds = new Set();
        rooms.set(newRoom, memberIds);
      }
      memberIds.add(device.id);
    }

    existing.name = device.name;
    existing.color = device.color;
    existing.deviceType = device.deviceType;
    existing.roomIds = nextRoomSet;
    existing.lastSeen = now;
    if (sessionId) existing.sessionId = sessionId;

    if (opts?.ws) {
      if (existing.ws && existing.ws !== opts.ws) {
        try {
          existing.ws.terminate();
        } catch {
          // ignore
        }
      }
      existing.ws = opts.ws;
      existing.isWsAlive = true;
    }

    if (opts?.sseRes) {
      if (existing.sseRes && existing.sseRes !== opts.sseRes && !existing.sseRes.writableEnded) {
        try {
          existing.sseRes.end();
        } catch {
          // ignore
        }
      }
      existing.sseRes = opts.sseRes;
    }

    return { client: existing, affectedRooms, changed };
  }

  const client: RoomClient = {
    ...device,
    sessionId: sessionId || crypto.randomUUID(),
    roomIds: nextRoomSet,
    joinedAt: now,
    lastSeen: now,
    ws: opts?.ws,
    isWsAlive: opts?.ws ? true : undefined,
    sseRes: opts?.sseRes,
    inbox: [],
  };

  clientsById.set(device.id, client);
  for (const roomId of nextRoomSet) {
    let memberIds = rooms.get(roomId);
    if (!memberIds) {
      memberIds = new Set();
      rooms.set(roomId, memberIds);
    }
    memberIds.add(device.id);
  }

  return { client, affectedRooms, changed: true };
};

const removeClientById = (deviceId: string, expectedSessionId?: string) => {
  const existing = clientsById.get(deviceId);
  if (!existing) return;

  // Guard against StrictMode / reconnect race where an old cleanup leave arrives after a newer join
  if (expectedSessionId && existing.sessionId !== expectedSessionId) {
    return;
  }

  if (existing.sseRes && !existing.sseRes.writableEnded) {
    try {
      existing.sseRes.end();
    } catch {
      // ignore
    }
  }

  const affectedRooms = new Set(existing.roomIds);
  clientsById.delete(deviceId);
  for (const roomId of affectedRooms) {
    const memberIds = rooms.get(roomId);
    memberIds?.delete(deviceId);
    if (memberIds && memberIds.size === 0) {
      rooms.delete(roomId);
    }
  }

  broadcastPresenceForRooms(affectedRooms);
};

const shareRoom = (a: RoomClient | undefined, b: RoomClient, fallbackRoomIds: string[]): boolean => {
  if (a) {
    for (const r of a.roomIds) {
      if (b.roomIds.has(r)) return true;
    }
  }
  for (const r of fallbackRoomIds) {
    if (b.roomIds.has(r)) return true;
  }
  return false;
};

const deliverMessageToTarget = (
  roomIds: string[],
  from: DeviceInfo,
  targetId: string,
  payload: { text: string; fileUrl?: string; fileName?: string; fileSize?: number },
): { delivered: boolean; messageId?: string; error?: string } => {
  const sender = clientsById.get(from.id);
  const target = clientsById.get(targetId);

  if (!target || !shareRoom(sender, target, roomIds)) {
    return { delivered: false, error: 'Device is no longer online.' };
  }

  const message: SharedMessage = {
    messageId: crypto.randomUUID(),
    fromId: from.id,
    fromName: from.name,
    fromColor: from.color,
    text: payload.text,
    fileUrl: payload.fileUrl,
    fileName: payload.fileName,
    fileSize: payload.fileSize,
    timestamp: Date.now(),
  };

  const wsPayload = { type: 'share:receive', ...message };
  const sentViaWs = safeWsSend(target.ws, wsPayload);
  safeSseSend(target.sseRes, 'share', wsPayload);

  if (!sentViaWs) {
    target.inbox.push(message);
    if (target.inbox.length > 50) {
      target.inbox.shift();
    }
  }

  return { delivered: true, messageId: message.messageId };
};

const parseDeviceBody = (raw: unknown): DeviceInfo | null => {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = sanitizeString(obj.id, 64);
  if (!id) return null;
  return {
    id,
    name: sanitizeString(obj.name, 48, 'Nearby Device'),
    color: sanitizeColor(obj.color),
    deviceType: sanitizeDeviceType(obj.deviceType),
  };
};

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  app.get('/api/network-id', (req, res) => {
    const rawIp = extractClientIp(req);
    const normalized = normalizeNetworkId(rawIp);
    res.setHeader('Cache-Control', 'no-store');
    res.json(normalized);
  });

  const jsonParser = express.json({ limit: '100kb' });
  const textOrJsonParser = express.text({ type: ['text/plain', 'application/json'], limit: '100kb' });

  app.post('/api/nearby/join', jsonParser, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomIds = parseRoomIds(body.roomId, body.roomIds);
    const device = parseDeviceBody(body.device);
    const sessionId = sanitizeString(body.sessionId, 64);

    if (roomIds.length === 0 || !device) {
      res.status(400).json({ error: 'Invalid room or device identifier.' });
      return;
    }

    const { client, affectedRooms, changed } = upsertClient(roomIds, device, sessionId);
    if (changed) {
      broadcastPresenceForRooms(affectedRooms);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      roomIds: Array.from(client.roomIds),
      devices: getDevicesForRoomIds(client.roomIds),
    });
  });

  app.post('/api/nearby/poll', jsonParser, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomIds = parseRoomIds(body.roomId, body.roomIds);
    const device = parseDeviceBody(body.device);
    const sessionId = sanitizeString(body.sessionId, 64);

    if (roomIds.length === 0 || !device) {
      res.status(400).json({ error: 'Invalid room or device identifier.' });
      return;
    }

    const { client, affectedRooms, changed } = upsertClient(roomIds, device, sessionId);
    if (changed) {
      broadcastPresenceForRooms(affectedRooms);
    }

    const messages = client.inbox.splice(0, client.inbox.length);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      devices: getDevicesForRoomIds(client.roomIds),
      messages,
    });
  });

  app.post('/api/nearby/send', jsonParser, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomIds = parseRoomIds(body.roomId, body.roomIds);
    const fromId = sanitizeString(body.fromId, 64);
    const targetId = sanitizeString(body.targetId, 64);

    if (roomIds.length === 0 || !fromId || !targetId) {
      res.status(400).json({ delivered: false, error: 'Missing room, sender, or target.' });
      return;
    }

    const sender = clientsById.get(fromId);
    const fromInfo: DeviceInfo = sender
      ? { id: sender.id, name: sender.name, color: sender.color, deviceType: sender.deviceType }
      : {
          id: fromId,
          name: sanitizeString(body.fromName, 48, 'Nearby Device'),
          color: sanitizeColor(body.fromColor),
          deviceType: 'desktop',
        };

    const text = typeof body.text === 'string' ? body.text.slice(0, 20_000) : '';
    const fileUrl = isAllowedFileUrl(body.fileUrl);
    const fileName = typeof body.fileName === 'string' ? sanitizeFileName(body.fileName) : undefined;
    const fileSize =
      typeof body.fileSize === 'number' && Number.isFinite(body.fileSize) && body.fileSize >= 0
        ? body.fileSize
        : undefined;

    if (!text.trim() && !fileUrl) {
      res.status(400).json({ delivered: false, error: 'Message and file are both empty.' });
      return;
    }

    const result = deliverMessageToTarget(roomIds, fromInfo, targetId, {
      text,
      fileUrl,
      fileName,
      fileSize,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.status(result.delivered ? 200 : 404).json(result);
  });

  app.post('/api/nearby/leave', textOrJsonParser, (req, res) => {
    let body: Record<string, unknown> = {};
    if (typeof req.body === 'string') {
      try {
        body = JSON.parse(req.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    } else if (req.body && typeof req.body === 'object') {
      body = req.body as Record<string, unknown>;
    }

    const deviceId = sanitizeString(body.deviceId, 64);
    const sessionId = sanitizeString(body.sessionId, 64) || undefined;

    if (deviceId) {
      removeClientById(deviceId, sessionId);
    }

    res.status(204).end();
  });

  app.get('/api/nearby/events', (req, res) => {
    const rawRoomIdsQuery = typeof req.query.roomIds === 'string' ? req.query.roomIds.split(',') : [];
    const roomIds = parseRoomIds(req.query.roomId, rawRoomIdsQuery);
    const deviceId = sanitizeString(req.query.deviceId, 64);
    const sessionId = sanitizeString(req.query.sessionId, 64);
    const name = sanitizeString(req.query.name, 48, 'Nearby Device');
    const color = sanitizeColor(req.query.color);
    const deviceType = sanitizeDeviceType(req.query.deviceType);

    if (roomIds.length === 0 || !deviceId) {
      res.status(400).json({ error: 'Missing roomId or deviceId.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const { client, affectedRooms, changed } = upsertClient(
      roomIds,
      { id: deviceId, name, color, deviceType },
      sessionId,
      { sseRes: res },
    );

    if (changed) {
      broadcastPresenceForRooms(affectedRooms);
    } else {
      safeSseSend(res, 'presence', {
        type: 'presence:sync',
        devices: getDevicesForRoomIds(client.roomIds),
      });
    }

    if (client.inbox.length > 0) {
      const pending = client.inbox.splice(0, client.inbox.length);
      for (const msg of pending) {
        safeSseSend(res, 'share', { type: 'share:receive', ...msg });
      }
    }

    const keepAliveTimer = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        clearInterval(keepAliveTimer);
        return;
      }
      client.lastSeen = Date.now();
      res.write(': keepalive\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(keepAliveTimer);
      if (client.sseRes === res) {
        client.sseRes = undefined;
      }
    });
  });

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

      while (totalCachedBytes + body.length > MAX_TOTAL_CACHE_BYTES && fileStore.size > 0) {
        const oldestKey = fileStore.keys().next().value;
        if (!oldestKey) break;
        const oldest = fileStore.get(oldestKey);
        fileStore.delete(oldestKey);
        if (oldest) {
          totalCachedBytes = Math.max(0, totalCachedBytes - oldest.size);
        }
      }

      const rawHeaderName =
        typeof req.headers['x-file-name'] === 'string'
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
    let currentDeviceId: string | null = null;
    let currentSessionId = '';

    ws.on('pong', () => {
      if (currentDeviceId) {
        const client = clientsById.get(currentDeviceId);
        if (client && client.ws === ws) {
          client.isWsAlive = true;
          client.lastSeen = Date.now();
        }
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
        if (currentDeviceId) {
          const client = clientsById.get(currentDeviceId);
          if (client) client.lastSeen = Date.now();
        }
        safeWsSend(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'join') {
        const roomIds = parseRoomIds(msg.roomId, msg.roomIds);
        const device = parseDeviceBody(msg.device);
        const sessionId = sanitizeString(msg.sessionId, 64) || crypto.randomUUID();
        if (roomIds.length === 0 || !device) {
          safeWsSend(ws, { type: 'error', message: 'Invalid room or device identifier.' });
          return;
        }

        currentDeviceId = device.id;
        currentSessionId = sessionId;
        const { affectedRooms } = upsertClient(roomIds, device, sessionId, { ws });
        broadcastPresenceForRooms(affectedRooms);
        return;
      }

      if (msg.type === 'leave') {
        if (currentDeviceId) {
          removeClientById(currentDeviceId, currentSessionId);
          currentDeviceId = null;
          currentSessionId = '';
        }
        return;
      }

      if (msg.type === 'share:send') {
        if (!currentDeviceId) return;
        const sender = clientsById.get(currentDeviceId);
        if (!sender) return;

        const targetId = sanitizeString(msg.targetId, 64);
        const text = typeof msg.text === 'string' ? msg.text.slice(0, 20_000) : '';
        const fileUrl = isAllowedFileUrl(msg.fileUrl);
        const fileName = typeof msg.fileName === 'string' ? sanitizeFileName(msg.fileName) : undefined;
        const fileSize =
          typeof msg.fileSize === 'number' && Number.isFinite(msg.fileSize) && msg.fileSize >= 0
            ? msg.fileSize
            : undefined;

        if (!text.trim() && !fileUrl) return;

        const result = deliverMessageToTarget(Array.from(sender.roomIds), sender, targetId, {
          text,
          fileUrl,
          fileName,
          fileSize,
        });

        safeWsSend(ws, {
          type: 'share:ack',
          targetId,
          delivered: result.delivered,
          error: result.error,
        });
      }
    });

    const handleDisconnect = () => {
      if (currentDeviceId) {
        const existing = clientsById.get(currentDeviceId);
        if (existing && existing.ws === ws) {
          removeClientById(currentDeviceId, currentSessionId);
        }
      }
      currentDeviceId = null;
      currentSessionId = '';
    };

    ws.on('close', handleDisconnect);
    ws.on('error', handleDisconnect);
  });

  const maintenanceInterval = setInterval(() => {
    purgeExpiredFiles();
    const now = Date.now();
    const staleIds: string[] = [];

    for (const [deviceId, client] of clientsById) {
      if (client.ws && client.ws.readyState === WebSocket.OPEN) {
        if (client.isWsAlive === false) {
          try {
            client.ws.terminate();
          } catch {
            // ignore
          }
          staleIds.push(deviceId);
          continue;
        }
        client.isWsAlive = false;
        try {
          client.ws.ping();
        } catch {
          staleIds.push(deviceId);
        }
        continue;
      }

      if (now - client.lastSeen > CLIENT_STALE_MS) {
        staleIds.push(deviceId);
      }
    }

    for (const id of staleIds) {
      removeClientById(id);
    }
  }, 15_000);

  server.on('close', () => {
    clearInterval(maintenanceInterval);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NexQR server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
