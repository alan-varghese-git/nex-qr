import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { isSupabaseConfigured, supabase } from '../supabase';
import { Loader2, Download, AlertCircle, Lock, ShieldCheck, Copy, Check } from 'lucide-react';
import { UAParser } from 'ua-parser-js';

interface QRRecord {
  short_id: string;
  type: string;
  original_url?: string | null;
  data?: { raw?: string } | null;
  scans?: number;
  analytics?: Array<Record<string, unknown>>;
  password?: string | null;
  expires_at?: string | null;
  max_scans?: number | null;
  is_locked?: boolean;
}

const getSafeHttpUrl = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
      ? ''
      : `https://${trimmed}`;
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
};

const RedirectHandler = () => {
  const { shortId } = useParams<{ shortId: string }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [mediaData, setMediaData] = useState<{ type: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Password protection states
  const [isPasswordProtected, setIsPasswordProtected] = useState(false);
  const [enteredPassword, setEnteredPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [qrDocData, setQrDocData] = useState<QRRecord | null>(null);

  const loggedShortIdRef = useRef<string | null>(null);

  const logScan = useCallback((qrData: QRRecord) => {
    if (!shortId || loggedShortIdRef.current === shortId) return;
    loggedShortIdRef.current = shortId;

    const parser = new UAParser(window.navigator.userAgent);
    const browser = parser.getBrowser();
    const os = parser.getOS();
    const device = parser.getDevice();

    const newAnalytics = [
      ...(qrData.analytics || []),
      {
        userAgent: window.navigator.userAgent,
        browser: `${browser.name || 'Unknown'} ${browser.version || ''}`.trim(),
        os: `${os.name || 'Unknown'} ${os.version || ''}`.trim(),
        device: device.type || 'desktop',
        timestamp: new Date().toISOString(),
      },
    ];

    supabase
      .from('qrcodes')
      .update({
        scans: (qrData.scans || 0) + 1,
        analytics: newAnalytics,
      })
      .eq('short_id', shortId)
      .then(({ error: updateError }) => {
        if (updateError) console.error('Failed to log scan:', updateError);
      });
  }, [shortId]);

  const executeRedirect = useCallback((qrData: QRRecord) => {
    logScan(qrData);

    if (qrData.type === 'URL' && qrData.original_url) {
      const safeUrl = getSafeHttpUrl(qrData.original_url);
      if (!safeUrl) {
        setError('Invalid or unsafe destination URL.');
        setLoading(false);
        return;
      }
      window.location.replace(safeUrl);
    } else if ((qrData.type === 'IMAGE' || qrData.type === 'VIDEO') && qrData.data?.raw) {
      const safeMediaUrl = getSafeHttpUrl(qrData.data.raw);
      if (!safeMediaUrl) {
        setError('Invalid or unsafe media URL.');
        setLoading(false);
        return;
      }
      setMediaData({ type: qrData.type, url: safeMediaUrl });
      setLoading(false);
    } else if (qrData.data?.raw) {
      setMediaData({ type: 'TEXT', url: qrData.data.raw });
      setLoading(false);
    } else {
      setError('Unsupported QR type for redirection.');
      setLoading(false);
    }
  }, [logScan]);

  useEffect(() => {
    let active = true;

    const handleScan = async () => {
      setLoading(true);
      setError('');
      setMediaData(null);
      setIsPasswordProtected(false);
      setEnteredPassword('');
      setPasswordError('');
      setQrDocData(null);

      if (!shortId) {
        setError('QR Code not found.');
        setLoading(false);
        return;
      }

      if (!isSupabaseConfigured) {
        setError('Backend storage is not configured for dynamic QR codes.');
        setLoading(false);
        return;
      }

      try {
        const { data: qrData, error: fetchError } = await supabase
          .from('qrcodes')
          .select('*')
          .eq('short_id', shortId)
          .single();

        if (!active) return;

        if (fetchError || !qrData) {
          setError('QR Code not found.');
          setLoading(false);
          return;
        }

        const record = qrData as QRRecord;
        setQrDocData(record);

        if (record.is_locked) {
          setError('This QR Code has been disabled by its creator.');
          setLoading(false);
          return;
        }

        if (record.expires_at) {
          const expiryDate = new Date(record.expires_at);
          if (new Date() > expiryDate) {
            setError('This QR Code has expired.');
            setLoading(false);
            return;
          }
        }

        if (record.max_scans && (record.scans || 0) >= record.max_scans) {
          setError('Maximum scan limit reached for this QR Code.');
          setLoading(false);
          return;
        }

        if (record.password) {
          setIsPasswordProtected(true);
          setLoading(false);
          return;
        }

        executeRedirect(record);
      } catch (err) {
        console.error(err);
        if (!active) return;
        setError('Error loading QR code data.');
        setLoading(false);
      }
    };

    handleScan();

    return () => {
      active = false;
    };
  }, [shortId, executeRedirect]);

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrDocData) return;
    if (enteredPassword === qrDocData.password) {
      setIsPasswordProtected(false);
      executeRedirect(qrDocData);
    } else {
      setPasswordError('Incorrect password. Please try again.');
    }
  };

  const handleCopyText = async () => {
    if (!mediaData?.url) return;
    try {
      await navigator.clipboard.writeText(mediaData.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[80vh] flex flex-col items-center justify-center space-y-4">
        <Loader2 className="w-12 h-12 animate-spin text-primary" />
        <p className="text-muted-foreground animate-pulse">Loading content...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-[80vh] flex flex-col items-center justify-center space-y-4 text-center px-4">
        <AlertCircle className="w-16 h-16 text-destructive" />
        <h2 className="text-2xl font-bold">Access Restricted</h2>
        <p className="text-muted-foreground max-w-md">{error}</p>
      </div>
    );
  }

  if (isPasswordProtected) {
    return (
      <div className="min-h-[80vh] flex flex-col items-center justify-center p-4">
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-8 shadow-xl w-full max-w-md text-center space-y-6">
          <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center text-primary">
            <Lock className="w-8 h-8" />
          </div>
          <div>
            <h2 className="text-2xl font-bold">Password Protected</h2>
            <p className="text-sm text-muted-foreground mt-1">This QR Code requires a password to view.</p>
          </div>
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <input
              type="password"
              value={enteredPassword}
              onChange={(e) => { setEnteredPassword(e.target.value); setPasswordError(''); }}
              className="w-full px-4 py-3 rounded-xl border bg-background text-center text-lg"
              placeholder="Enter password"
              autoFocus
              required
            />
            {passwordError && <p className="text-xs text-destructive">{passwordError}</p>}
            <button
              type="submit"
              className="w-full flex items-center justify-center gap-2 bg-primary text-primary-foreground py-3 rounded-xl font-medium hover:bg-primary/90 transition-colors"
            >
              <ShieldCheck size={18} /> Unlock Content
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-4">
      <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-6 shadow-xl w-full max-w-2xl text-center space-y-6">
        <h2 className="text-2xl font-bold tracking-tight">Shared Content</h2>
        
        <div className="rounded-xl overflow-hidden bg-muted/30 border border-border/50 flex items-center justify-center min-h-[300px] p-4">
          {mediaData?.type === 'IMAGE' && (
            <img src={mediaData.url} alt="Shared" className="max-w-full max-h-[60vh] object-contain" />
          )}
          {mediaData?.type === 'VIDEO' && (
            <video src={mediaData.url} controls className="max-w-full max-h-[60vh]" />
          )}
          {mediaData?.type === 'TEXT' && (
            <p className="text-base font-mono whitespace-pre-wrap break-words text-left w-full">{mediaData.url}</p>
          )}
        </div>

        {mediaData?.type === 'TEXT' ? (
          <button
            onClick={handleCopyText}
            className="inline-flex items-center justify-center px-6 py-3 bg-primary text-primary-foreground font-semibold rounded-xl hover:bg-primary/90 transition-all active:scale-95 gap-2"
          >
            {copied ? <Check size={18} /> : <Copy size={18} />}
            {copied ? 'Copied!' : 'Copy Content'}
          </button>
        ) : mediaData ? (
          <a 
            href={mediaData.url} 
            download
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center px-8 py-4 bg-primary text-primary-foreground font-semibold rounded-xl hover:bg-primary/90 transition-all active:scale-95 gap-2 w-full sm:w-auto shadow-lg shadow-primary/25"
          >
            <Download size={20} />
            Download {mediaData.type === 'IMAGE' ? 'Image' : 'Video'}
          </a>
        ) : null}
      </div>
    </div>
  );
};

export default RedirectHandler;
