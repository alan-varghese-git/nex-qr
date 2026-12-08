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
const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#d946ef', '#f43f5e'];
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

type DeviceType = 'mobile' | 'tablet' | 'desktop';

interface Device {
  id: string;
  name: string;
  color: string;
  deviceType?: DeviceType;
  isSelf?: boolean;
  via?: 'http' | 'supabase';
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
  const supabaseChannelRef = useRef<RealtimeChannel | null>(null);
  const httpAvailableRef = useRef<boolean>(false);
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

  // Merge devices discovered via built-in HTTP/SSE server and optional Supabase cloud bridge
  const devices = useMemo(() => {
    const merged = new Map<string, Device>();
    for (const d of supabaseDevices) {
      merged.set(d.id, d);
    }
    for (const d of httpDevices) {
      merged.set(d.id, d);
    }
    return Array.from(merged.values());
  }, [httpDevices, supabaseDevices]);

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

  // Detect ALL available local network keys (both public IPv4 and server-observed IPv4 / IPv6 /64).
  // Resolving /api/network-id immediately avoids waiting on blocked third-party IP services while
  // adding IPv4 as soon as api.ipify.org responds so dual-stack devices always match.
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

  // Connect via built-in HTTP + SSE real-time API (primary) and optional silent Supabase cloud bridge
  useEffect(() => {
    const roomIds = activeRoomIdsKey ? activeRoomIdsKey.split('|') : [];
    const primaryRoom = roomIds[0];
    if (!isOptedIn || roomIds.length === 0 || !primaryRoom) {
      return;
    }

    let cancelled = false;
    let pollTimer: number | null = null;
    let retryTimer: number | null = null;
    const sessionId = nanoid();

    const devicePayload = {
      id: self.id,
      name: self.name,
      color: self.color,
      deviceType: self.deviceType || 'desktop',
    };

    const parseDevices = (rawDevices: unknown, via: 'http' | 'supabase'): Device[] => {
      if (!Array.isArray(rawDevices)) return [];
      return rawDevices
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          id: String(item.id || ''),
          name: String(item.name || 'Nearby Device'),
          color: String(item.color || '#3b82f6'),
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
        fromColor: String(msg.fromColor || '#3b82f6'),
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
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    // Optional Supabase Realtime bridge (silent unless it is the sole transport on a static host)
    const startSupabaseBridge = (isPrimary: boolean) => {
      if (cancelled || !isSupabaseConfigured || supabaseChannelRef.current) {
        if (isPrimary && !cancelled) {
          setConnectionState('error');
          setConnectionError('Unable to reach the nearby discovery service. Check your connection and retry.');
        }
        return;
      }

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
                color: presence.color || '#3b82f6',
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
            // Only surface an error if the built-in HTTP server is NOT connected
            if (isPrimary && !httpAvailableRef.current) {
              setConnectionState('error');
              setConnectionError('Realtime connection failed. Please try again.');
            }
          }
        });

      supabaseChannelRef.current = channel;
    };

    const startEventStream = () => {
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

    const pollServer = async () => {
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
        if (!cancelled && !supabaseReadyRef.current) {
          setConnectionState('reconnecting');
        }
      }
    };

    const connectHttpTransport = async (attempt = 0) => {
      if (cancelled) return;
      setConnectionState(attempt > 0 ? 'reconnecting' : 'connecting');
      setConnectionError(null);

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
        if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
          httpAvailableRef.current = false;
          startSupabaseBridge(true);
          return;
        }

        if (!res.ok) {
          throw new Error(`Join failed with status ${res.status}`);
        }

        const data = (await res.json()) as { devices?: unknown };
        httpAvailableRef.current = true;
        setHttpDevices(parseDevices(data.devices, 'http'));
        setConnectionState('connected');
        setConnectionError(null);

        // Attach SSE for instant push + periodic poll heartbeat (works through all proxies)
        startEventStream();
        clearTimers();
        pollTimer = window.setInterval(() => {
          void pollServer();
        }, 2500);

        // Also start silent Supabase cloud bridge if configured (bridges across separate deployments)
        if (isSupabaseConfigured) {
          startSupabaseBridge(false);
        }
      } catch {
        if (cancelled) return;
        const delayMs = Math.min(1000 * Math.pow(2, Math.min(attempt, 3)), 6000);
        setConnectionState('reconnecting');
        retryTimer = window.setTimeout(() => {
          void connectHttpTransport(attempt + 1);
        }, delayMs);
      }
    };

    void connectHttpTransport(0);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && httpAvailableRef.current) {
        void pollServer();
        if (!eventSourceRef.current || eventSourceRef.current.readyState === EventSource.CLOSED) {
          startEventStream();
        }
      }
    };

    const handlePageUnload = () => {
      if (httpAvailableRef.current && typeof navigator.sendBeacon === 'function') {
        const payload = JSON.stringify({ deviceId: self.id, sessionId });
        navigator.sendBeacon('/api/nearby/leave', new Blob([payload], { type: 'application/json' }));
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
      supabaseReadyRef.current = false;
      setHttpDevices([]);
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

      // If peer is only connected over Supabase (different deployment), upload to public temporary host
      if (!httpAvailableRef.current || selectedDevice?.via === 'supabase') {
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
    const textPayload = message;
    const fileUrlPayload = attachedFileUrl;
    const fileNamePayload = attachedFileName;
    const fileSizePayload = attachedFileSize;

    const preferSupabase = target.via === 'supabase' && supabaseReadyRef.current && supabaseChannelRef.current;

    if (!preferSupabase && httpAvailableRef.current) {
      closeModal();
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
            text: textPayload,
            fileUrl: fileUrlPayload,
            fileName: fileNamePayload,
            fileSize: fileSizePayload,
          }),
        });
        const data = (await res.json()) as { delivered?: boolean; error?: string };
        if (res.ok && data.delivered) {
          showToast('success', `Sent to ${target.name}`);
          return;
        }
        // Fallback to Supabase if target was only reachable there
        if (supabaseReadyRef.current && supabaseChannelRef.current) {
          await supabaseChannelRef.current.send({
            type: 'broadcast',
            event: 'share_data',
            payload: {
              messageId: nanoid(),
              targetId: target.id,
              fromName: self.name,
              fromColor: self.color,
              text: textPayload,
              fileUrl: fileUrlPayload,
              fileName: fileNamePayload,
              fileSize: fileSizePayload,
            },
          });
          showToast('success', `Sent to ${target.name}`);
          return;
        }
        showToast('error', data.error || 'Device went offline before delivery.');
      } catch {
        showToast('error', 'Failed to deliver message. Check your connection.');
      }
      return;
    }

    if (supabaseReadyRef.current && supabaseChannelRef.current) {
      await supabaseChannelRef.current.send({
        type: 'broadcast',
        event: 'share_data',
        payload: {
          messageId: nanoid(),
          targetId: target.id,
          fromName: self.name,
          fromColor: self.color,
          text: textPayload,
          fileUrl: fileUrlPayload,
          fileName: fileNamePayload,
          fileSize: fileSizePayload,
        },
      });
      showToast('success', `Sent to ${target.name}`);
      closeModal();
      return;
    }

    showToast('error', 'Connection lost. Waiting to reconnect...');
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
        <div className="bg-card border rounded-2xl p-8 text-center shadow-lg space-y-6">
          <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto">
            <Radar className="w-10 h-10 text-primary" />
          </div>

          <div>
            <h2 className="text-2xl font-bold mb-2">Local Network Discovery</h2>
            <p className="text-muted-foreground text-sm">
              Discover other devices on your Wi-Fi network—or pair across networks with a Room Code—to instantly share links, text, and files.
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

          <div className="bg-muted/50 p-4 rounded-xl text-sm text-left">
            <p className="flex items-start gap-2 text-muted-foreground">
              <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>
                You will appear to nearby devices as <strong>{self.name}</strong>
                {primaryNetworkId ? (
                  <>
                    {' '}on network <strong className="font-mono text-xs">{primaryNetworkId}</strong>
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
                className="flex-1 px-3 py-2.5 text-sm font-mono uppercase tracking-wider border rounded-xl bg-background focus:ring-2 focus:ring-primary/20 outline-none"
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
          className={`flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-medium ${
            sendFeedback.type === 'success'
              ? 'bg-green-500/10 border-green-500/30 text-green-600 dark:text-green-400'
              : 'bg-destructive/10 border-destructive/30 text-destructive'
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
      <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-card border rounded-2xl p-4 shadow-sm">
        <div className="flex items-center gap-4">
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center text-white font-bold shadow-md relative"
            style={{ backgroundColor: self.color }}
          >
            {self.name.charAt(0)}
            <span
              className={`absolute -bottom-1 -right-1 w-4 h-4 border-2 border-card rounded-full ${
                connectionState === 'connected'
                  ? 'bg-green-500'
                  : connectionState === 'error'
                    ? 'bg-destructive'
                    : 'bg-amber-500 animate-pulse'
              }`}
            />
          </div>
          <div>
            <p className="text-sm text-muted-foreground font-medium">You appear as</p>
            <h3 className="text-lg font-bold">{self.name}</h3>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <div className="flex items-center gap-2 bg-muted/50 px-3.5 py-2 rounded-full border text-sm font-medium">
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
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-primary bg-primary/10 hover:bg-primary/20 rounded-full transition-colors"
          >
            <QrCode className="w-3.5 h-3.5" />
            {roomMode === 'code' ? 'Share Room' : 'Pair via Code'}
          </button>

          {roomMode === 'code' && primaryNetworkId && (
            <button
              type="button"
              onClick={handleSwitchToLocalNetwork}
              className="px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground border rounded-full transition-colors"
            >
              Wi-Fi Auto
            </button>
          )}

          <button
            onClick={() => {
              setIsOptedIn(false);
              setSearchParams({}, { replace: true });
            }}
            className="px-3 py-2 text-xs font-medium text-muted-foreground hover:text-destructive border rounded-full hover:border-destructive/30 transition-colors"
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
      <div className="bg-card border rounded-2xl p-8 shadow-sm min-h-[400px] flex flex-col relative overflow-hidden">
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
                <div className="absolute inset-0 bg-primary/10 rounded-full animate-ping" />
                <div
                  className="absolute inset-2 bg-primary/20 rounded-full animate-ping"
                  style={{ animationDelay: '0.2s' }}
                />
                <Radar className="w-10 h-10 text-primary" />
              </div>
              <p className="font-medium text-foreground">No other devices found yet.</p>
              <p className="text-sm mt-1 max-w-md">
                {roomMode === 'code'
                  ? `Open this same NexQR link on another device and enter code ${roomCode}, or scan the Room QR code.`
                  : 'Open this same NexQR link on another device on the same Wi-Fi—or use Pair via Code if your phone is on cellular or a VPN.'}
              </p>
              <button
                type="button"
                onClick={roomMode === 'code' ? () => setShowPairModal(true) : handleCreateQuickRoom}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-primary/10 text-primary hover:bg-primary/20 rounded-xl transition-colors"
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
                className="group flex flex-col items-center gap-3 p-4 rounded-2xl border-2 border-transparent hover:border-primary/30 hover:bg-muted/30 transition-all hover:scale-105"
              >
                <div
                  className="w-16 h-16 rounded-2xl flex items-center justify-center text-white shadow-md transition-transform group-active:scale-95"
                  style={{ backgroundColor: device.color }}
                >
                  <DeviceIcon type={device.deviceType} className="w-8 h-8" />
                </div>
                <div className="text-center">
                  <p className="font-semibold text-sm">{device.name}</p>
                  <p className="text-xs text-green-500 font-medium">Online • Click to send</p>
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
                  <div className="bg-white p-4 rounded-2xl shadow-sm border">
                    <QRCodeSVG value={pairShareUrl} size={180} />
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
                    className="flex-1 px-3 py-2 text-sm font-mono uppercase tracking-wider border rounded-xl bg-background outline-none focus:ring-2 focus:ring-primary/20"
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
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shadow-sm"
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
                className="w-full p-3 border rounded-xl bg-background/50 focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors min-h-[120px] resize-none"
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
                className="w-16 h-16 rounded-full flex items-center justify-center text-white text-2xl font-bold shadow-lg mx-auto"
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
                  className="flex items-center justify-between p-4 bg-primary/10 border border-primary/20 rounded-xl hover:bg-primary/20 transition-colors group text-left"
                >
                  <div className="flex items-center gap-3 overflow-hidden">
                    <div className="p-2 bg-background rounded-lg group-hover:shadow-sm transition-all flex-shrink-0">
                      <Paperclip className="w-5 h-5 text-primary" />
                    </div>
                    <div className="truncate">
                      <p className="text-sm font-bold text-foreground truncate">{receivedData.fileName || 'Shared File'}</p>
                      <p className="text-xs text-muted-foreground">{formatFileSize(receivedData.fileSize)} • Temporary download</p>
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
