import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import {
  Radar,
  Smartphone,
  Laptop,
  Tablet,
  Send,
  X,
  Wifi,
  ShieldAlert,
  Loader2,
  Paperclip,
  FileDown,
  Check,
  AlertCircle,
  Hash,
  QrCode,
  Copy,
  RefreshCw,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../../supabase';
import { nanoid } from 'nanoid';

const ADJECTIVES = ['Neon', 'Happy', 'Clever', 'Brave', 'Swift', 'Silent', 'Cosmic', 'Turbo', 'Crypto', 'Laser'];
const NOUNS = ['Falcon', 'Tiger', 'Ninja', 'Robot', 'Dragon', 'Phoenix', 'Panther', 'Wizard', 'Ghost', 'Rider'];
const COLORS = ['#EBAE29', '#589C80', '#D97706', '#2A9D8F', '#E76F51', '#3B82F6', '#10B981', '#F59E0B', '#0EA5E9'];
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const RELAY_BASE_URL = 'https://ntfy.sh';
const PEER_TTL_MS = 120_000;

type DeviceType = 'mobile' | 'tablet' | 'desktop';
type TransportSource = 'http' | 'relay' | 'broadcast' | 'supabase';

interface Device {
  id: string;
  name: string;
  color: string;
  deviceType?: DeviceType;
  isSelf?: boolean;
  via?: TransportSource;
  lastSeen?: number;
}

interface SharedData {
  fromName: string;
  fromColor: string;
  text: string;
  timestamp: number;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
}

interface RelayCryptoContext {
  topic: string;
  aesKey: CryptoKey | null;
}

const generateDeviceName = () =>
  `${ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)]} ${NOUNS[Math.floor(Math.random() * NOUNS.length)]}`;

const generateColor = () => COLORS[Math.floor(Math.random() * COLORS.length)];

const generateRoomCode = () => {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
};

const normalizeRoomCode = (raw: string): string =>
  raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

const sanitizeTopicKey = (raw: string): string =>
  raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');

const detectDeviceType = (): DeviceType => {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent;
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) return 'mobile';
  return 'desktop';
};

const formatFileSize = (bytes?: number | null): string => {
  if (!bytes || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
};

const isSafeFileUrl = (url?: string): boolean => {
  if (!url) return false;
  if (/^\/api\/nearby\/files\/[a-f0-9]{32}$/.test(url)) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const isIpv4 = (ip: string): boolean => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip.trim());

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

const base64ToBytes = (b64: string): Uint8Array => {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const fallbackHash = (input: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
};

const deriveRelayCrypto = async (roomId: string): Promise<RelayCryptoContext> => {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const encoder = new TextEncoder();
      const topicDigest = await window.crypto.subtle.digest('SHA-256', encoder.encode(`nexqr-topic-v1:${roomId}`));
      const keyDigest = await window.crypto.subtle.digest('SHA-256', encoder.encode(`nexqr-e2ee-v1:${roomId}`));
      const aesKey = await window.crypto.subtle.importKey('raw', keyDigest, { name: 'AES-GCM' }, false, [
        'encrypt',
        'decrypt',
      ]);
      return {
        topic: `nexqr-${toHex(topicDigest).slice(0, 32)}`,
        aesKey,
      };
    } catch {
      // Fall through to deterministic topic without WebCrypto
    }
  }
  return {
    topic: `nexqr-${fallbackHash(`nexqr-topic-v1:${roomId}`)}`,
    aesKey: null,
  };
};

const encodeRelayPayload = async (ctx: RelayCryptoContext, payload: Record<string, unknown>): Promise<string> => {
  const plaintext = JSON.stringify(payload);
  if (!ctx.aesKey || !window.crypto?.subtle) {
    return JSON.stringify({ v: 1, plain: plaintext });
  }
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    ctx.aesKey,
    new TextEncoder().encode(plaintext),
  );
  return JSON.stringify({
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(encrypted)),
  });
};

const decodeRelayPayload = async (
  ctx: RelayCryptoContext,
  raw: string,
): Promise<Record<string, unknown> | null> => {
  try {
    const envelope = JSON.parse(raw) as { v?: number; iv?: string; ct?: string; plain?: string };
    if (envelope.v !== 1) return null;
    if (envelope.plain) {
      return JSON.parse(envelope.plain) as Record<string, unknown>;
    }
    if (envelope.iv && envelope.ct && ctx.aesKey && window.crypto?.subtle) {
      const iv = base64ToBytes(envelope.iv);
      const ct = base64ToBytes(envelope.ct);
      const decrypted = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        ctx.aesKey,
        ct as BufferSource,
      );
      return JSON.parse(new TextDecoder().decode(decrypted)) as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
};

const DeviceIcon = ({ type, className }: { type?: DeviceType; className?: string }) => {
  if (type === 'mobile') return <Smartphone className={className} />;
  if (type === 'tablet') return <Tablet className={className} />;
  return <Laptop className={className} />;
};

const NearbyDevices = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRoomParam = normalizeRoomCode(searchParams.get('room') || '');

  const [networkKeys, setNetworkKeys] = useState<string[]>([]);
  const [networkLoading, setNetworkLoading] = useState(true);
  const [networkError, setNetworkError] = useState<string | null>(null);

  const [roomMode, setRoomMode] = useState<'network' | 'code'>(initialRoomParam ? 'code' : 'network');
  const [roomCode, setRoomCode] = useState<string>(initialRoomParam);
  const [roomCodeInput, setRoomCodeInput] = useState<string>(initialRoomParam);
  const [showPairModal, setShowPairModal] = useState(false);
  const [copiedPairLink, setCopiedPairLink] = useState(false);

  const [isOptedIn, setIsOptedIn] = useState<boolean>(Boolean(initialRoomParam));
  const [connectionState, setConnectionState] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error'>('idle');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [httpDevices, setHttpDevices] = useState<Device[]>([]);
  const [relayDevices, setRelayDevices] = useState<Device[]>([]);
  const [broadcastDevices, setBroadcastDevices] = useState<Device[]>([]);
  const [supabaseDevices, setSupabaseDevices] = useState<Device[]>([]);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);

  // Send state
  const [message, setMessage] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [attachedFileUrl, setAttachedFileUrl] = useState<string | null>(null);
  const [attachedFileName, setAttachedFileName] = useState<string | null>(null);
  const [attachedFileSize, setAttachedFileSize] = useState<number | null>(null);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [receivedData, setReceivedData] = useState<SharedData | null>(null);
  const [copiedText, setCopiedText] = useState(false);

  const [self] = useState<Device>(() => ({
    id: nanoid(),
    name: generateDeviceName(),
    color: generateColor(),
    deviceType: detectDeviceType(),
    isSelf: true,
  }));

  const eventSourceRef = useRef<EventSource | null>(null);
  const relayEventSourceRef = useRef<EventSource | null>(null);
  const relayCryptoRef = useRef<RelayCryptoContext | null>(null);
  const broadcastChannelRef = useRef<BroadcastChannel | null>(null);
  const supabaseChannelRef = useRef<RealtimeChannel | null>(null);

  const httpAvailableRef = useRef<boolean>(false);
  const relayReadyRef = useRef<boolean>(false);
  const supabaseReadyRef = useRef<boolean>(false);

  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const seenMessageIdsRef = useRef<Set<string>>(new Set());

  const primaryNetworkId = networkKeys[0] ?? null;

  const activeRoomIds = useMemo(() => {
    if (roomMode === 'code' && roomCode.length >= 4) {
      return [`nearby-room-${roomCode.toLowerCase()}`];
    }
    if (networkKeys.length > 0) {
      return Array.from(new Set(networkKeys.map((k) => `local-network-${sanitizeTopicKey(k)}`)));
    }
    return [];
  }, [roomMode, roomCode, networkKeys]);

  const activeRoomIdsKey = activeRoomIds.join('|');
  const primaryRoomId = activeRoomIds[0] ?? null;

  // Merge peers discovered across all active transports (deduplicated by device ID)
  const devices = useMemo(() => {
    const merged = new Map<string, Device>();
    for (const d of supabaseDevices) merged.set(d.id, d);
    for (const d of relayDevices) merged.set(d.id, d);
    for (const d of httpDevices) merged.set(d.id, d);
    for (const d of broadcastDevices) merged.set(d.id, d);
    return Array.from(merged.values());
  }, [httpDevices, relayDevices, broadcastDevices, supabaseDevices]);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setSendFeedback({ type, text });
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      setSendFeedback(null);
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (uploadXhrRef.current) uploadXhrRef.current.abort();
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  // Detect local network keys: both IPv4 (api.ipify.org) and server-observed IPv4 / IPv6 /64
  const runNetworkDetection = useCallback((signal?: AbortSignal) => {
    const fetchWithTimeout = async (url: string, timeoutMs: number, includeCreds: boolean): Promise<Response> => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
      const onParentAbort = () => controller.abort();
      signal?.addEventListener('abort', onParentAbort);
      try {
        return await fetch(url, {
          signal: controller.signal,
          cache: 'no-store',
          credentials: includeCreds ? 'include' : 'omit',
        });
      } finally {
        window.clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onParentAbort);
      }
    };

    const collected: string[] = [];
    let pendingCount = 2;

    const addKey = (key: string, preferFirst: boolean) => {
      if (!key || signal?.aborted) return;
      if (!collected.includes(key)) {
        if (preferFirst) {
          collected.unshift(key);
        } else {
          collected.push(key);
        }
      }
      setNetworkKeys([...collected]);
      setNetworkError(null);
      setNetworkLoading(false);
    };

    const markDone = () => {
      pendingCount -= 1;
      if (pendingCount <= 0 && !signal?.aborted) {
        if (collected.length === 0) {
          setNetworkError('Could not auto-detect your Wi-Fi network. You can retry or pair using a Room Code.');
        }
        setNetworkLoading(false);
      }
    };

    void fetchWithTimeout('/api/network-id', 3000, true)
      .then(async (res) => {
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) return;
        const data = (await res.json()) as { networkId?: string };
        if (data.networkId) {
          addKey(data.networkId.trim(), false);
        }
      })
      .catch(() => {})
      .finally(markDone);

    void fetchWithTimeout('https://api.ipify.org?format=json', 3500, false)
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { ip?: string };
        if (data.ip && isIpv4(data.ip)) {
          addKey(data.ip.trim(), true);
        }
      })
      .catch(() => {})
      .finally(markDone);
  }, []);

  const handleRetryNetwork = () => {
    setNetworkLoading(true);
    setNetworkError(null);
    setNetworkKeys([]);
    runNetworkDetection();
  };

  useEffect(() => {
    const controller = new AbortController();
    runNetworkDetection(controller.signal);
    return () => controller.abort();
  }, [runNetworkDetection]);

  // Multi-transport discovery effect:
  // 1. Same-browser BroadcastChannel (instant multi-tab sync on any host, including Vercel)
  // 2. Built-in /api/nearby/* HTTP + SSE server (when running on Express/Node)
  // 3. Encrypted HTTPS SSE Relay via ntfy.sh (serverless cross-device sync on Vercel, GitHub Pages, or across AI Studio URLs)
  // 4. Silent Supabase Realtime bridge (optional bonus when Supabase Realtime is active; never throws UI errors)
  useEffect(() => {
    const roomIds = activeRoomIdsKey ? activeRoomIdsKey.split('|') : [];
    const primaryRoom = roomIds[0];
    if (!isOptedIn || roomIds.length === 0 || !primaryRoom) {
      return;
    }

    let cancelled = false;
    let pollTimer: number | null = null;
    let relayHeartbeatTimer: number | null = null;
    let peerPruneTimer: number | null = null;
    let retryTimer: number | null = null;
    const sessionId = nanoid();

    const relayPeersMap = new Map<string, Device>();
    const bcPeersMap = new Map<string, Device>();

    const devicePayload = {
      id: self.id,
      name: self.name,
      color: self.color,
      deviceType: self.deviceType || 'desktop',
    };

    const syncRelayState = () => {
      if (cancelled) return;
      const now = Date.now();
      for (const [id, peer] of relayPeersMap) {
        if (peer.lastSeen && now - peer.lastSeen > PEER_TTL_MS) {
          relayPeersMap.delete(id);
        }
      }
      setRelayDevices(Array.from(relayPeersMap.values()));
    };

    const syncBroadcastState = () => {
      if (cancelled) return;
      const now = Date.now();
      for (const [id, peer] of bcPeersMap) {
        if (peer.lastSeen && now - peer.lastSeen > PEER_TTL_MS) {
          bcPeersMap.delete(id);
        }
      }
      setBroadcastDevices(Array.from(bcPeersMap.values()));
    };

    const parseDevices = (rawDevices: unknown, via: TransportSource): Device[] => {
      if (!Array.isArray(rawDevices)) return [];
      return rawDevices
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          id: String(item.id || ''),
          name: String(item.name || 'Nearby Device'),
          color: String(item.color || '#589C80'),
          deviceType: (item.deviceType as DeviceType) || 'desktop',
          isSelf: item.id === self.id,
          via,
        }))
        .filter((d) => Boolean(d.id));
    };

    const handleIncomingMessage = (msg: Record<string, unknown>) => {
      const messageId = typeof msg.messageId === 'string' ? msg.messageId : '';
      if (messageId) {
        if (seenMessageIdsRef.current.has(messageId)) return;
        seenMessageIdsRef.current.add(messageId);
        if (seenMessageIdsRef.current.size > 200) {
          const oldest = seenMessageIdsRef.current.values().next().value;
          if (oldest) seenMessageIdsRef.current.delete(oldest);
        }
      }

      setCopiedText(false);
      setReceivedData({
        fromName: String(msg.fromName || 'Nearby Device'),
        fromColor: String(msg.fromColor || '#589C80'),
        text: typeof msg.text === 'string' ? msg.text : '',
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
        fileUrl: isSafeFileUrl(typeof msg.fileUrl === 'string' ? msg.fileUrl : undefined)
          ? String(msg.fileUrl)
          : undefined,
        fileName: typeof msg.fileName === 'string' ? msg.fileName : undefined,
        fileSize: typeof msg.fileSize === 'number' ? msg.fileSize : undefined,
      });
    };

    const clearTimers = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (relayHeartbeatTimer !== null) {
        window.clearInterval(relayHeartbeatTimer);
        relayHeartbeatTimer = null;
      }
      if (peerPruneTimer !== null) {
        window.clearInterval(peerPruneTimer);
        peerPruneTimer = null;
      }
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    // 1. Same-browser BroadcastChannel for instant multi-tab discovery
    const startBroadcastChannel = () => {
      if (typeof BroadcastChannel === 'undefined') return;
      try {
        const bc = new BroadcastChannel(`nexqr-nearby-${primaryRoom}`);
        broadcastChannelRef.current = bc;

        bc.onmessage = (event) => {
          if (cancelled) return;
          const data = event.data as Record<string, unknown> | null;
          if (!data || typeof data !== 'object') return;
          if (data.fromId === self.id) return;

          if (data.type === 'hello' || data.type === 'welcome' || data.type === 'heartbeat') {
            const peer = data.device as Record<string, unknown> | undefined;
            if (peer && typeof peer.id === 'string' && peer.id !== self.id) {
              bcPeersMap.set(peer.id, {
                id: peer.id,
                name: String(peer.name || 'Nearby Device'),
                color: String(peer.color || '#589C80'),
                deviceType: (peer.deviceType as DeviceType) || 'desktop',
                via: 'broadcast',
                lastSeen: Date.now(),
              });
              syncBroadcastState();
              if (data.type === 'hello') {
                bc.postMessage({ type: 'welcome', fromId: self.id, device: devicePayload });
              }
            }
          } else if (data.type === 'bye' && typeof data.fromId === 'string') {
            bcPeersMap.delete(data.fromId);
            syncBroadcastState();
          } else if (data.type === 'share' && data.targetId === self.id) {
            handleIncomingMessage(data);
          }
        };

        bc.postMessage({ type: 'hello', fromId: self.id, device: devicePayload });
      } catch {
        // Ignore if BroadcastChannel is unavailable in private browsing
      }
    };

    // 2. Encrypted Serverless HTTPS Relay (works on Vercel, GitHub Pages, and cross-instance AI Studio!)
    const publishToRelay = async (ctx: RelayCryptoContext, payload: Record<string, unknown>, keepalive = false) => {
      try {
        const body = await encodeRelayPayload(ctx, payload);
        await fetch(`${RELAY_BASE_URL}/${ctx.topic}`, {
          method: 'POST',
          body,
          keepalive,
          cache: 'no-store',
        });
      } catch {
        // Ignore transient publish failure
      }
    };

    const startEncryptedRelay = async () => {
      if (cancelled || typeof EventSource === 'undefined') return;
      const ctx = await deriveRelayCrypto(primaryRoom);
      if (cancelled) return;
      relayCryptoRef.current = ctx;

      if (relayEventSourceRef.current) {
        relayEventSourceRef.current.close();
        relayEventSourceRef.current = null;
      }

      const es = new EventSource(`${RELAY_BASE_URL}/${ctx.topic}/sse?since=30s`);
      relayEventSourceRef.current = es;

      let sentInitialHello = false;

      es.addEventListener('open', () => {
        if (cancelled) return;
        relayReadyRef.current = true;
        setConnectionState('connected');
        setConnectionError(null);

        if (!sentInitialHello) {
          sentInitialHello = true;
          void publishToRelay(ctx, { type: 'hello', fromId: self.id, device: devicePayload });
        }
      });

      es.onmessage = (event) => {
        if (cancelled) return;
        void (async () => {
          try {
            const outer = JSON.parse(String(event.data)) as { event?: string; message?: string };
            if (outer.event !== 'message' || typeof outer.message !== 'string') return;

            const data = await decodeRelayPayload(ctx, outer.message);
            if (!data || cancelled) return;
            if (data.fromId === self.id) return;

            if (data.type === 'hello' || data.type === 'welcome' || data.type === 'heartbeat') {
              const peer = data.device as Record<string, unknown> | undefined;
              if (peer && typeof peer.id === 'string' && peer.id !== self.id) {
                relayPeersMap.set(peer.id, {
                  id: peer.id,
                  name: String(peer.name || 'Nearby Device'),
                  color: String(peer.color || '#589C80'),
                  deviceType: (peer.deviceType as DeviceType) || 'desktop',
                  via: 'relay',
                  lastSeen: Date.now(),
                });
                syncRelayState();

                if (data.type === 'hello') {
                  void publishToRelay(ctx, {
                    type: 'welcome',
                    fromId: self.id,
                    to: peer.id,
                    device: devicePayload,
                  });
                }
              }
            } else if (data.type === 'bye' && typeof data.fromId === 'string') {
              relayPeersMap.delete(data.fromId);
              syncRelayState();
            } else if (data.type === 'share' && data.targetId === self.id) {
              handleIncomingMessage(data);
            }
          } catch {
            // Ignore malformed messages
          }
        })();
      };

      es.onerror = () => {
        if (cancelled) return;
        relayReadyRef.current = false;
        if (!httpAvailableRef.current && !supabaseReadyRef.current) {
          setConnectionState('reconnecting');
        }
      };

      // Gentle 50-second heartbeat to stay online without hitting public relay rate limits
      relayHeartbeatTimer = window.setInterval(() => {
        if (!cancelled && relayReadyRef.current) {
          void publishToRelay(ctx, { type: 'heartbeat', fromId: self.id, device: devicePayload });
        }
      }, 50_000);
    };

    // 3. Optional silent Supabase Realtime bridge
    const startSupabaseBridge = () => {
      if (cancelled || !isSupabaseConfigured || supabaseChannelRef.current) return;

      const channel = supabase.channel(primaryRoom, {
        config: {
          presence: {
            key: self.id,
          },
        },
      });

      channel
        .on('presence', { event: 'sync' }, () => {
          if (cancelled) return;
          const state = channel.presenceState();
          const onlineDevices: Device[] = [];

          for (const key in state) {
            const presences = state[key] as Array<{ name?: string; color?: string; deviceType?: DeviceType }>;
            if (presences.length > 0) {
              const presence = presences[0];
              onlineDevices.push({
                id: key,
                name: presence.name || 'Unknown Device',
                color: presence.color || '#589C80',
                deviceType: presence.deviceType || 'desktop',
                isSelf: key === self.id,
                via: 'supabase',
              });
            }
          }

          setSupabaseDevices(onlineDevices);
        })
        .on('broadcast', { event: 'share_data' }, (payload) => {
          if (cancelled) return;
          const data = payload.payload;
          if (data?.targetId === self.id) {
            handleIncomingMessage(data);
          }
        })
        .subscribe(async (status) => {
          if (cancelled) return;
          if (status === 'SUBSCRIBED') {
            supabaseReadyRef.current = true;
            setConnectionState('connected');
            setConnectionError(null);
            await channel.track({
              name: self.name,
              color: self.color,
              deviceType: self.deviceType,
              onlineAt: new Date().toISOString(),
            });
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            supabaseReadyRef.current = false;
            // Silent failure: built-in HTTP server + Encrypted HTTPS Relay + BroadcastChannel keep discovery working!
          }
        });

      supabaseChannelRef.current = channel;
    };

    // 4. Built-in Express /api/nearby/* HTTP + SSE server
    const startHttpEventStream = () => {
      if (cancelled || typeof EventSource === 'undefined') return;
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }

      const params = new URLSearchParams({
        roomId: primaryRoom,
        roomIds: roomIds.join(','),
        deviceId: devicePayload.id,
        sessionId,
        name: devicePayload.name,
        color: devicePayload.color,
        deviceType: devicePayload.deviceType,
      });

      const es = new EventSource(`/api/nearby/events?${params.toString()}`, { withCredentials: true });
      eventSourceRef.current = es;

      es.addEventListener('presence', (event) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((event as MessageEvent).data) as { devices?: unknown };
          setHttpDevices(parseDevices(data.devices, 'http'));
          setConnectionState('connected');
          setConnectionError(null);
        } catch {
          // ignore
        }
      });

      es.addEventListener('share', (event) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((event as MessageEvent).data) as Record<string, unknown>;
          handleIncomingMessage(data);
        } catch {
          // ignore
        }
      });
    };

    const pollHttpServer = async () => {
      if (cancelled) return;
      try {
        const res = await fetch('/api/nearby/poll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          cache: 'no-store',
          body: JSON.stringify({ roomId: primaryRoom, roomIds, sessionId, device: devicePayload }),
        });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json') || cancelled) return;
        const data = (await res.json()) as { devices?: unknown; messages?: Record<string, unknown>[] };
        httpAvailableRef.current = true;
        setHttpDevices(parseDevices(data.devices, 'http'));
        setConnectionState('connected');
        setConnectionError(null);

        if (Array.isArray(data.messages)) {
          for (const msg of data.messages) {
            handleIncomingMessage(msg);
          }
        }
      } catch {
        if (!cancelled && !relayReadyRef.current && !supabaseReadyRef.current) {
          setConnectionState('reconnecting');
        }
      }
    };

    const initTransports = async () => {
      setConnectionState('connecting');
      setConnectionError(null);

      // Start instant same-browser BroadcastChannel + Encrypted HTTPS Relay right away
      startBroadcastChannel();
      void startEncryptedRelay();
      if (isSupabaseConfigured) {
        startSupabaseBridge();
      }

      // Probe built-in /api/nearby/join (present in AI Studio / Node; 404 on static Vercel/GH Pages)
      try {
        const res = await fetch('/api/nearby/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          cache: 'no-store',
          body: JSON.stringify({ roomId: primaryRoom, roomIds, sessionId, device: devicePayload }),
        });

        if (cancelled) return;
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as { devices?: unknown };
          httpAvailableRef.current = true;
          setHttpDevices(parseDevices(data.devices, 'http'));
          setConnectionState('connected');
          setConnectionError(null);
          startHttpEventStream();
          pollTimer = window.setInterval(() => {
            void pollHttpServer();
          }, 2500);
        } else {
          httpAvailableRef.current = false;
        }
      } catch {
        httpAvailableRef.current = false;
      }

      // Prune stale relay/broadcast peers periodically
      peerPruneTimer = window.setInterval(() => {
        syncRelayState();
        syncBroadcastState();
      }, 20_000);
    };

    void initTransports();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (httpAvailableRef.current) {
          void pollHttpServer();
          if (!eventSourceRef.current || eventSourceRef.current.readyState === EventSource.CLOSED) {
            startHttpEventStream();
          }
        }
        if (relayCryptoRef.current && relayReadyRef.current) {
          void publishToRelay(relayCryptoRef.current, { type: 'heartbeat', fromId: self.id, device: devicePayload });
        }
        if (broadcastChannelRef.current) {
          broadcastChannelRef.current.postMessage({ type: 'hello', fromId: self.id, device: devicePayload });
        }
      }
    };

    const handlePageUnload = () => {
      if (httpAvailableRef.current && typeof navigator.sendBeacon === 'function') {
        const payload = JSON.stringify({ deviceId: self.id, sessionId });
        navigator.sendBeacon('/api/nearby/leave', new Blob([payload], { type: 'application/json' }));
      }
      if (broadcastChannelRef.current) {
        broadcastChannelRef.current.postMessage({ type: 'bye', fromId: self.id });
      }
      if (relayCryptoRef.current && relayReadyRef.current) {
        void publishToRelay(relayCryptoRef.current, { type: 'bye', fromId: self.id }, true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageUnload);

    return () => {
      cancelled = true;
      clearTimers();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageUnload);

      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }

      if (relayEventSourceRef.current) {
        relayEventSourceRef.current.close();
        relayEventSourceRef.current = null;
      }

      if (relayCryptoRef.current && relayReadyRef.current) {
        void publishToRelay(relayCryptoRef.current, { type: 'bye', fromId: self.id }, true);
      }
      relayCryptoRef.current = null;

      if (broadcastChannelRef.current) {
        try {
          broadcastChannelRef.current.postMessage({ type: 'bye', fromId: self.id });
          broadcastChannelRef.current.close();
        } catch {
          // ignore
        }
        broadcastChannelRef.current = null;
      }

      if (httpAvailableRef.current) {
        void fetch('/api/nearby/leave', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          keepalive: true,
          body: JSON.stringify({ deviceId: self.id, sessionId }),
        }).catch(() => {});
      }

      if (supabaseChannelRef.current) {
        supabase.removeChannel(supabaseChannelRef.current);
        supabaseChannelRef.current = null;
      }

      httpAvailableRef.current = false;
      relayReadyRef.current = false;
      supabaseReadyRef.current = false;
      setHttpDevices([]);
      setRelayDevices([]);
      setBroadcastDevices([]);
      setSupabaseDevices([]);
      setConnectionState('idle');
    };
  }, [activeRoomIdsKey, isOptedIn, self]);

  const uploadViaTmpFiles = (file: File, input: HTMLInputElement) => {
    const formData = new FormData();
    formData.append('file', file);

    const xhr = new XMLHttpRequest();
    uploadXhrRef.current = xhr;
    xhr.open('POST', 'https://tmpfiles.org/api/v1/upload', true);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        setUploadProgress((event.loaded / event.total) * 100);
      }
    };

    xhr.onload = () => {
      uploadXhrRef.current = null;
      setUploadingFile(false);
      input.value = '';
      if (xhr.status === 200) {
        try {
          const response = JSON.parse(xhr.responseText);
          const rawUrl: string | undefined = response?.data?.url;
          if (!rawUrl) throw new Error('Missing URL in upload response');
          const directUrl = rawUrl.replace('tmpfiles.org/', 'tmpfiles.org/dl/');
          setAttachedFileUrl(directUrl);
          setAttachedFileName(file.name);
          setAttachedFileSize(file.size);
        } catch (parseErr) {
          console.error('Upload parse error:', parseErr);
          setUploadError('Failed to parse upload response.');
        }
      } else {
        setUploadError(`Upload failed with status: ${xhr.status}`);
      }
    };

    xhr.onerror = () => {
      uploadXhrRef.current = null;
      setUploadingFile(false);
      input.value = '';
      setUploadError('Upload failed. Please check your connection.');
    };

    xhr.send(formData);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('File exceeds the 25 MB limit.');
      input.value = '';
      return;
    }

    setUploadError('');
    setUploadingFile(true);
    setUploadProgress(0);

    try {
      if (uploadXhrRef.current) uploadXhrRef.current.abort();

      // Use tmpfiles when on static hosting (Vercel/GH Pages) or sending to a cross-deployment peer
      if (!httpAvailableRef.current || selectedDevice?.via === 'relay' || selectedDevice?.via === 'supabase') {
        uploadViaTmpFiles(file, input);
        return;
      }

      const xhr = new XMLHttpRequest();
      uploadXhrRef.current = xhr;
      xhr.open('POST', '/api/nearby/upload', true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          setUploadProgress((event.loaded / event.total) * 100);
        }
      };

      xhr.onload = () => {
        uploadXhrRef.current = null;
        if (xhr.status === 200) {
          setUploadingFile(false);
          input.value = '';
          try {
            const response = JSON.parse(xhr.responseText) as { url?: string; name?: string; size?: number };
            if (!response.url) throw new Error('Missing URL');
            setAttachedFileUrl(response.url);
            setAttachedFileName(response.name || file.name);
            setAttachedFileSize(response.size ?? file.size);
          } catch {
            setUploadError('Failed to process uploaded file.');
          }
        } else if (xhr.status === 404 || xhr.status === 405) {
          uploadViaTmpFiles(file, input);
        } else {
          setUploadingFile(false);
          input.value = '';
          setUploadError(`Upload failed (status ${xhr.status}).`);
        }
      };

      xhr.onerror = () => {
        uploadXhrRef.current = null;
        setUploadingFile(false);
        input.value = '';
        setUploadError('Upload failed. Please check your connection.');
      };

      xhr.send(file);
    } catch (err: unknown) {
      setUploadError(`Upload setup failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
      setUploadingFile(false);
      input.value = '';
    }
  };

  const closeModal = () => {
    if (uploadXhrRef.current) {
      uploadXhrRef.current.abort();
      uploadXhrRef.current = null;
    }
    setSelectedDevice(null);
    setMessage('');
    setUploadError('');
    setAttachedFileUrl(null);
    setAttachedFileName(null);
    setAttachedFileSize(null);
    setUploadingFile(false);
    setUploadProgress(0);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDevice || (!message.trim() && !attachedFileUrl) || !primaryRoomId) return;

    const target = selectedDevice;
    const messageId = nanoid();
    const sharedPayload = {
      type: 'share',
      messageId,
      fromId: self.id,
      fromName: self.name,
      fromColor: self.color,
      targetId: target.id,
      text: message,
      fileUrl: attachedFileUrl,
      fileName: attachedFileName,
      fileSize: attachedFileSize,
      timestamp: Date.now(),
    };

    closeModal();
    let delivered = false;

    // 1. Same-browser tab delivery via BroadcastChannel
    if (target.via === 'broadcast' && broadcastChannelRef.current) {
      try {
        broadcastChannelRef.current.postMessage(sharedPayload);
        delivered = true;
      } catch {
        // continue to other transports
      }
    }

    // 2. Built-in Express HTTP server delivery
    if (!delivered && httpAvailableRef.current && target.via === 'http') {
      try {
        const res = await fetch('/api/nearby/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            roomId: primaryRoomId,
            roomIds: activeRoomIds,
            fromId: self.id,
            fromName: self.name,
            fromColor: self.color,
            targetId: target.id,
            text: sharedPayload.text,
            fileUrl: sharedPayload.fileUrl,
            fileName: sharedPayload.fileName,
            fileSize: sharedPayload.fileSize,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { delivered?: boolean };
          if (data.delivered) delivered = true;
        }
      } catch {
        // continue to relay fallback
      }
    }

    // 3. Encrypted HTTPS Relay delivery (works across Vercel, Phone + Laptop, and different origins)
    if (!delivered && relayCryptoRef.current) {
      try {
        const body = await encodeRelayPayload(relayCryptoRef.current, sharedPayload);
        const res = await fetch(`${RELAY_BASE_URL}/${relayCryptoRef.current.topic}`, {
          method: 'POST',
          body,
          cache: 'no-store',
        });
        if (res.ok) delivered = true;
      } catch {
        // continue to supabase fallback
      }
    }

    // 4. Optional Supabase Realtime delivery
    if (!delivered && supabaseReadyRef.current && supabaseChannelRef.current) {
      try {
        await supabaseChannelRef.current.send({
          type: 'broadcast',
          event: 'share_data',
          payload: sharedPayload,
        });
        delivered = true;
      } catch {
        // ignore
      }
    }

    if (delivered) {
      showToast('success', `Sent to ${target.name}`);
    } else {
      showToast('error', 'Failed to deliver message. Please try again.');
    }
  };

  const handleCopyText = async () => {
    if (!receivedData?.text) return;
    try {
      await navigator.clipboard.writeText(receivedData.text);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 2000);
    } catch (err) {
      console.error('Clipboard copy failed:', err);
    }
  };

  const handleJoinRoomCode = (codeRaw: string) => {
    const normalized = normalizeRoomCode(codeRaw);
    if (normalized.length < 4) return;
    setRoomCode(normalized);
    setRoomCodeInput(normalized);
    setRoomMode('code');
    setSearchParams({ room: normalized }, { replace: true });
    setIsOptedIn(true);
    setShowPairModal(false);
  };

  const handleSwitchToLocalNetwork = () => {
    setRoomMode('network');
    setRoomCode('');
    setRoomCodeInput('');
    setSearchParams({}, { replace: true });
    if (networkKeys.length === 0 && !networkLoading) {
      handleRetryNetwork();
    }
  };

  const handleCreateQuickRoom = () => {
    const code = generateRoomCode();
    setRoomCode(code);
    setRoomCodeInput(code);
    setRoomMode('code');
    setSearchParams({ room: code }, { replace: true });
    setIsOptedIn(true);
    setShowPairModal(true);
  };

  const pairShareUrl = roomCode
    ? `${window.location.origin}${window.location.pathname}#/nearby?room=${encodeURIComponent(roomCode)}`
    : `${window.location.origin}${window.location.pathname}#/nearby`;

  const handleCopyPairLink = async () => {
    try {
      await navigator.clipboard.writeText(pairShareUrl);
      setCopiedPairLink(true);
      window.setTimeout(() => setCopiedPairLink(false), 2000);
    } catch {
      // ignore
    }
  };

  if (networkLoading && roomMode === 'network' && !isOptedIn) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <Loader2 className="w-12 h-12 text-primary animate-spin mb-4" />
        <p className="text-muted-foreground">Initializing network radar...</p>
      </div>
    );
  }

  if (!isOptedIn) {
    return (
      <div className="max-w-md mx-auto mt-10">
        <div className="bg-card/85 backdrop-blur-md border rounded-2xl p-8 text-center shadow-lg space-y-6">
          <div className="w-20 h-20 bg-primary/15 rounded-full flex items-center justify-center mx-auto">
            <Radar className="w-10 h-10 text-primary" />
          </div>

          <div>
            <h2 className="text-2xl font-bold mb-2">Local Network Discovery</h2>
            <p className="text-muted-foreground text-sm">
              Discover other devices on your Wi-Fi network—or pair across networks with a Room Code—to instantly share encrypted links, text, and files.
            </p>
          </div>

          {networkError && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-left text-amber-600 dark:text-amber-400">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div className="flex-1">
                <p>{networkError}</p>
                <button
                  type="button"
                  onClick={handleRetryNetwork}
                  className="mt-1.5 inline-flex items-center gap-1 font-semibold underline"
                >
                  <RefreshCw className="w-3 h-3" /> Retry network detection
                </button>
              </div>
            </div>
          )}

          <div className="bg-muted/60 p-4 rounded-xl text-sm text-left">
            <p className="flex items-start gap-2 text-muted-foreground">
              <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0 text-brand-teal" />
              <span>
                You will appear to nearby devices as <strong className="text-foreground">{self.name}</strong>
                {primaryNetworkId ? (
                  <>
                    {' '}on network <strong className="font-mono text-xs text-foreground">{primaryNetworkId}</strong>
                  </>
                ) : null}
                .
              </span>
            </p>
          </div>

          <div className="space-y-3">
            <button
              onClick={() => {
                setRoomMode('network');
                setIsOptedIn(true);
              }}
              disabled={!primaryNetworkId}
              className="w-full bg-primary text-primary-foreground py-3 rounded-xl font-semibold hover:bg-primary/90 transition-all hover:scale-[1.01] active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Enable Wi-Fi Discovery
            </button>

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">or pair with a room code</span>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleJoinRoomCode(roomCodeInput);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={roomCodeInput}
                onChange={(e) => setRoomCodeInput(normalizeRoomCode(e.target.value))}
                placeholder="Enter 6-char code"
                className="flex-1 px-3 py-2.5 text-sm font-mono uppercase tracking-wider border rounded-xl bg-background/80 focus:ring-2 focus:ring-primary/30 outline-none"
              />
              <button
                type="submit"
                disabled={roomCodeInput.length < 4}
                className="px-4 py-2.5 text-sm font-semibold border rounded-xl hover:bg-muted transition-colors disabled:opacity-50"
              >
                Join
              </button>
            </form>

            <button
              type="button"
              onClick={handleCreateQuickRoom}
              className="w-full py-2.5 text-sm font-medium text-primary hover:bg-primary/10 rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              <QrCode className="w-4 h-4" /> Create Room Code &amp; QR
            </button>
          </div>
        </div>
      </div>
    );
  }

  const otherDevices = devices.filter((d) => !d.isSelf);

  return (
    <div className="max-w-4xl mx-auto space-y-6 relative">
      {/* Delivery feedback toast */}
      {sendFeedback && (
        <div
          className={`flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-medium backdrop-blur-sm ${
            sendFeedback.type === 'success'
              ? 'bg-brand-teal/15 border-brand-teal/40 text-brand-teal dark:text-brand-cream'
              : 'bg-destructive/15 border-destructive/30 text-destructive'
          }`}
        >
          <span className="flex items-center gap-2">
            {sendFeedback.type === 'success' ? <Check className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            {sendFeedback.text}
          </span>
          <button onClick={() => setSendFeedback(null)} className="p-0.5 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header Info */}
      <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-card/85 backdrop-blur-md border rounded-2xl p-4 shadow-sm">
        <div className="flex items-center gap-4">
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center text-[#132228] font-bold shadow-md relative"
            style={{ backgroundColor: self.color }}
          >
            {self.name.charAt(0)}
            <span
              className={`absolute -bottom-1 -right-1 w-4 h-4 border-2 border-card rounded-full ${
                connectionState === 'connected'
                  ? 'bg-brand-teal'
                  : connectionState === 'error'
                    ? 'bg-destructive'
                    : 'bg-brand-gold animate-pulse'
              }`}
            />
          </div>
          <div>
            <p className="text-sm text-muted-foreground font-medium">You appear as</p>
            <h3 className="text-lg font-bold">{self.name}</h3>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <div className="flex items-center gap-2 bg-muted/60 px-3.5 py-2 rounded-xl border text-sm font-medium">
            {roomMode === 'code' ? (
              <>
                <Hash className="w-4 h-4 text-primary" />
                <span className="font-mono tracking-wider">{roomCode}</span>
              </>
            ) : (
              <>
                <Wifi className="w-4 h-4 text-primary" />
                <span className="font-mono text-xs">{primaryNetworkId || 'Local Network'}</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (roomMode !== 'code' && !roomCode) {
                setRoomCodeInput('');
              }
              setShowPairModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-primary bg-primary/15 hover:bg-primary/25 rounded-xl transition-colors"
          >
            <QrCode className="w-3.5 h-3.5" />
            {roomMode === 'code' ? 'Share Room' : 'Pair via Code'}
          </button>

          {roomMode === 'code' && primaryNetworkId && (
            <button
              type="button"
              onClick={handleSwitchToLocalNetwork}
              className="px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground border rounded-xl transition-colors"
            >
              Wi-Fi Auto
            </button>
          )}

          <button
            onClick={() => {
              setIsOptedIn(false);
              setSearchParams({}, { replace: true });
            }}
            className="px-3 py-2 text-xs font-medium text-muted-foreground hover:text-destructive border rounded-xl hover:border-destructive/30 transition-colors"
          >
            Leave
          </button>
        </div>
      </div>

      {connectionError && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-sm text-destructive">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{connectionError}</span>
        </div>
      )}

      {/* Radar View */}
      <div className="bg-card/85 backdrop-blur-md border rounded-2xl p-8 shadow-sm min-h-[400px] flex flex-col relative overflow-hidden">
        <div className="text-center mb-8 relative z-10">
          <h2 className="text-2xl font-bold flex items-center justify-center gap-2">
            <Radar className="text-primary animate-pulse" /> Radar
          </h2>
          <p className="text-muted-foreground text-sm mt-1">
            {connectionState === 'connecting' || connectionState === 'reconnecting'
              ? 'Connecting to radar...'
              : otherDevices.length > 0
                ? `${otherDevices.length} ${otherDevices.length === 1 ? 'device' : 'devices'} ready to receive`
                : roomMode === 'code'
                  ? `Waiting for devices in Room ${roomCode}...`
                  : 'Looking for devices on your network...'}
          </p>
        </div>

        {/* The Grid of Devices */}
        <div className="flex-1 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6 relative z-10">
          {otherDevices.length === 0 ? (
            <div className="col-span-full flex flex-col items-center justify-center text-center text-muted-foreground py-8">
              <div className="relative w-24 h-24 flex items-center justify-center mb-4">
                <div className="absolute inset-0 bg-primary/15 rounded-full animate-ping" />
                <div
                  className="absolute inset-2 bg-brand-teal/25 rounded-full animate-ping"
                  style={{ animationDelay: '0.2s' }}
                />
                <Radar className="w-10 h-10 text-primary" />
              </div>
              <p className="font-medium text-foreground">No other devices found yet.</p>
              <p className="text-sm mt-1 max-w-md">
                {roomMode === 'code'
                  ? `Open NexQR on another device and enter code ${roomCode}, or scan the Room QR code.`
                  : 'Open Nearby on another device on the same Wi-Fi—or use Pair via Code if your phone is on cellular or a VPN.'}
              </p>
              <button
                type="button"
                onClick={roomMode === 'code' ? () => setShowPairModal(true) : handleCreateQuickRoom}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-primary/15 text-primary hover:bg-primary/25 rounded-xl transition-colors"
              >
                <QrCode className="w-4 h-4" />
                {roomMode === 'code' ? 'Show Pairing QR' : 'Pair Across Networks with QR'}
              </button>
            </div>
          ) : (
            otherDevices.map((device) => (
              <button
                key={device.id}
                onClick={() => setSelectedDevice(device)}
                className="group flex flex-col items-center gap-3 p-4 rounded-2xl border-2 border-transparent hover:border-primary/40 hover:bg-muted/40 transition-all hover:scale-105"
              >
                <div
                  className="w-16 h-16 rounded-2xl flex items-center justify-center text-[#132228] shadow-md transition-transform group-active:scale-95"
                  style={{ backgroundColor: device.color }}
                >
                  <DeviceIcon type={device.deviceType} className="w-8 h-8" />
                </div>
                <div className="text-center">
                  <p className="font-semibold text-sm">{device.name}</p>
                  <p className="text-xs text-brand-teal dark:text-primary font-medium">Online · Click to send</p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Pair via Room Code / QR Modal */}
      {showPairModal && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card border shadow-2xl rounded-2xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex items-center justify-between bg-muted/20">
              <div className="flex items-center gap-2">
                <QrCode className="w-5 h-5 text-primary" />
                <h3 className="font-bold text-sm">Pair Devices with Room Code</h3>
              </div>
              <button onClick={() => setShowPairModal(false)} className="p-1 hover:bg-muted rounded-full transition-colors">
                <X className="w-5 h-5 text-muted-foreground" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {roomMode === 'code' && roomCode ? (
                <div className="flex flex-col items-center text-center space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Scan this QR code with another device to join room <strong className="text-foreground font-mono">{roomCode}</strong> instantly.
                  </p>
                  <div className="bg-[#F5EED2] p-4 rounded-2xl shadow-sm border">
                    <QRCodeSVG value={pairShareUrl} size={180} bgColor="#F5EED2" fgColor="#132228" />
                  </div>
                  <div className="flex items-center gap-2 w-full">
                    <div className="flex-1 px-3 py-2 bg-muted/50 border rounded-xl font-mono text-lg font-bold tracking-widest text-center">
                      {roomCode}
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyPairLink}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-primary text-primary-foreground text-sm font-semibold rounded-xl hover:bg-primary/90 transition-colors"
                    >
                      {copiedPairLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copiedPairLink ? 'Copied' : 'Link'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Use a Room Code if your devices are on different networks (e.g., Wi-Fi + cellular or VPN).
                  </p>
                  <button
                    type="button"
                    onClick={handleCreateQuickRoom}
                    className="w-full py-2.5 bg-primary text-primary-foreground font-semibold rounded-xl hover:bg-primary/90 transition-colors"
                  >
                    Generate New Room Code
                  </button>
                </div>
              )}

              <div className="border-t pt-4">
                <p className="text-xs font-medium text-muted-foreground mb-2">Or join an existing room code:</p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleJoinRoomCode(roomCodeInput);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(normalizeRoomCode(e.target.value))}
                    placeholder="e.g. X7K9P2"
                    className="flex-1 px-3 py-2 text-sm font-mono uppercase tracking-wider border rounded-xl bg-background outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <button
                    type="submit"
                    disabled={roomCodeInput.length < 4}
                    className="px-4 py-2 text-sm font-semibold border rounded-xl hover:bg-muted transition-colors disabled:opacity-50"
                  >
                    Join Room
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Send Modal */}
      {selectedDevice && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card border shadow-2xl rounded-2xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b flex items-center justify-between bg-muted/20">
              <div className="flex items-center gap-3">
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#132228] text-xs font-bold shadow-sm"
                  style={{ backgroundColor: selectedDevice.color }}
                >
                  {selectedDevice.name.charAt(0)}
                </div>
                <div>
                  <h3 className="font-bold text-sm">Send to {selectedDevice.name}</h3>
                </div>
              </div>
              <button onClick={closeModal} className="p-1 hover:bg-muted rounded-full transition-colors">
                <X className="w-5 h-5 text-muted-foreground" />
              </button>
            </div>
            <form onSubmit={handleSend} className="p-4 space-y-4">
              <textarea
                autoFocus
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Type a message, URL, or paste QR data..."
                className="w-full p-3 border rounded-xl bg-background/60 focus:bg-background focus:ring-2 focus:ring-primary/30 outline-none transition-colors min-h-[120px] resize-none"
              />

              {attachedFileUrl ? (
                <div className="flex items-center justify-between p-3 bg-muted rounded-xl border">
                  <div className="flex items-center gap-3 overflow-hidden">
                    <Paperclip className="w-5 h-5 text-primary flex-shrink-0" />
                    <div className="truncate">
                      <p className="text-sm font-medium truncate">{attachedFileName}</p>
                      <p className="text-xs text-muted-foreground">{formatFileSize(attachedFileSize)}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachedFileUrl(null);
                      setAttachedFileName(null);
                      setAttachedFileSize(null);
                    }}
                    className="p-1.5 hover:bg-background rounded-full transition-colors"
                  >
                    <X className="w-4 h-4 text-muted-foreground" />
                  </button>
                </div>
              ) : uploadingFile ? (
                <div className="p-3 bg-muted rounded-xl border space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>Uploading file...</span>
                    <span>{Math.round(uploadProgress)}%</span>
                  </div>
                  <div className="w-full bg-background rounded-full h-1.5 overflow-hidden border">
                    <div
                      className="bg-primary h-full transition-all duration-300 ease-out"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <input type="file" id="nearby-file-upload" className="hidden" onChange={handleFileUpload} />
                  <label
                    htmlFor="nearby-file-upload"
                    className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted rounded-lg transition-colors cursor-pointer border border-transparent hover:border-border"
                  >
                    <Paperclip className="w-4 h-4" /> Attach File (max 25 MB)
                  </label>
                </div>
              )}

              {uploadError && (
                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive">
                  <AlertCircle size={14} className="flex-shrink-0" />
                  <span>{uploadError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={(!message.trim() && !attachedFileUrl) || uploadingFile}
                  className="flex items-center gap-2 px-6 py-2 bg-primary text-primary-foreground text-sm font-semibold rounded-lg hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  <Send className="w-4 h-4" /> Send
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receive Modal */}
      {receivedData && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card border shadow-2xl rounded-2xl w-full max-w-md overflow-hidden">
            <div className="p-6 text-center space-y-4 relative">
              <button
                onClick={() => setReceivedData(null)}
                className="absolute top-4 right-4 p-1 hover:bg-muted rounded-full transition-colors"
              >
                <X className="w-5 h-5 text-muted-foreground" />
              </button>

              <div
                className="w-16 h-16 rounded-full flex items-center justify-center text-[#132228] text-2xl font-bold shadow-lg mx-auto"
                style={{ backgroundColor: receivedData.fromColor }}
              >
                {receivedData.fromName.charAt(0)}
              </div>

              <div>
                <h3 className="font-bold text-lg">{receivedData.fromName} shared data</h3>
                <p className="text-xs text-muted-foreground">Just now via Nearby</p>
              </div>

              {receivedData.text && (
                <div className="bg-muted/50 p-4 rounded-xl text-left border">
                  <p className="whitespace-pre-wrap break-all text-sm font-medium">{receivedData.text}</p>
                </div>
              )}

              {receivedData.fileUrl && (
                <a
                  href={receivedData.fileUrl}
                  download={receivedData.fileName || undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-4 bg-primary/10 border border-primary/25 rounded-xl hover:bg-primary/20 transition-colors group text-left"
                >
                  <div className="flex items-center gap-3 overflow-hidden">
                    <div className="p-2 bg-background rounded-lg group-hover:shadow-sm transition-all flex-shrink-0">
                      <Paperclip className="w-5 h-5 text-primary" />
                    </div>
                    <div className="truncate">
                      <p className="text-sm font-bold text-foreground truncate">{receivedData.fileName || 'Shared File'}</p>
                      <p className="text-xs text-muted-foreground">{formatFileSize(receivedData.fileSize)} · Temporary download</p>
                    </div>
                  </div>
                  <FileDown className="w-5 h-5 text-primary flex-shrink-0 ml-2" />
                </a>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setReceivedData(null)}
                  className="flex-1 px-4 py-3 border font-medium rounded-xl hover:bg-muted transition-colors"
                >
                  Dismiss
                </button>
                {receivedData.text && (
                  <button
                    onClick={handleCopyText}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-primary text-primary-foreground font-semibold rounded-xl hover:bg-primary/90 transition-colors shadow-md"
                  >
                    {copiedText && <Check size={16} />}
                    {copiedText ? 'Copied!' : 'Copy Text'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default NearbyDevices;
