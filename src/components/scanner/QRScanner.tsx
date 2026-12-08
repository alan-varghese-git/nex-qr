import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Camera, Image as ImageIcon, Copy, Check, ExternalLink, RefreshCw, AlertCircle } from 'lucide-react';
import { Html5QrcodeScanner, Html5Qrcode } from 'html5-qrcode';
import { useNavigate } from 'react-router-dom';

const readStoredBool = (key: string, fallback: boolean): boolean => {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? Boolean(JSON.parse(val)) : fallback;
  } catch {
    return fallback;
  }
};

const playChime = () => {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    osc.onended = () => {
      ctx.close().catch(() => {});
    };
  } catch {
    // Audio playback may be blocked until user interaction
  }
};

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const QRScanner = () => {
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'camera' | 'image'>('camera');
  const [isScanning, setIsScanning] = useState(false);
  const [cameraSession, setCameraSession] = useState(0);
  const scannerRef = useRef<Html5QrcodeScanner | null>(null);
  const activeTabRef = useRef<'camera' | 'image'>(activeTab);
  const navigate = useNavigate();

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const handleScanSuccess = useCallback(
    (decodedText: string) => {
      setScanError(null);
      if (readStoredBool('playScanSound', true)) {
        playChime();
      }

      const autoOpenLinks = readStoredBool('autoOpenLinks', true);

      // Check if it's an internal app link
      if (autoOpenLinks) {
        try {
          const url = new URL(decodedText);
          const isInternalHost =
            url.origin === window.location.origin || url.hostname === 'nex-qr.vercel.app';
          if (isInternalHost && url.hash.startsWith('#/')) {
            if (scannerRef.current && activeTabRef.current === 'camera') {
              scannerRef.current.clear().catch(() => {});
              scannerRef.current = null;
            }
            navigate(url.hash.slice(1));
            return;
          }
        } catch {
          // Not a valid URL; treat as plain scanned text
        }
      }

      setScanResult(decodedText);
      setIsScanning(false);
      if (scannerRef.current && activeTabRef.current === 'camera') {
        scannerRef.current.clear().catch(() => {});
        scannerRef.current = null;
      }
    },
    [navigate]
  );

  useEffect(() => {
    let mounted = true;

    if (activeTab === 'camera') {
      const startScanner = () => {
        if (!mounted || !document.getElementById('qr-reader')) return;
        try {
          if (!scannerRef.current) {
            scannerRef.current = new Html5QrcodeScanner(
              'qr-reader',
              { fps: 10, qrbox: { width: 250, height: 250 } },
              false
            );
          }

          scannerRef.current.render(handleScanSuccess, () => {
            // Ignore frame-by-frame decode misses
          });
          setIsScanning(true);
        } catch (err) {
          console.error('Scanner init error', err);
          setScanError('Could not initialize camera scanner.');
        }
      };

      const timer = window.setTimeout(startScanner, 100);
      return () => {
        mounted = false;
        window.clearTimeout(timer);
        if (scannerRef.current) {
          scannerRef.current.clear().catch(() => {});
          scannerRef.current = null;
        }
      };
    }
  }, [activeTab, cameraSession, handleScanSuccess]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    if (input.files && input.files.length > 0) {
      const file = input.files[0];
      setScanError(null);
      const html5QrCode = new Html5Qrcode('image-qr-reader');
      try {
        const result = await html5QrCode.scanFile(file, false);
        handleScanSuccess(result);
      } catch (err) {
        console.error('Image QR scan failed:', err);
        setScanError('No QR code found in the selected image.');
        setScanResult(null);
      } finally {
        try {
          html5QrCode.clear();
        } catch {
          // Ignore cleanup errors if element was not populated
        }
        input.value = '';
      }
    }
  };

  const handleCopy = async () => {
    if (!scanResult) return;
    try {
      await navigator.clipboard.writeText(scanResult);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Copy failed:', err);
      setScanError('Could not copy to clipboard.');
    }
  };

  const resetCamera = () => {
    setScanResult(null);
    setScanError(null);
    setCameraSession((prev) => prev + 1);
  };

  const resultIsUrl = scanResult ? isValidHttpUrl(scanResult) : false;

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      <div className="text-center space-y-2">
        <h2 className="text-3xl font-bold tracking-tight">Scanner</h2>
        <p className="text-muted-foreground">Scan QR codes using your camera or by uploading an image.</p>
      </div>

      <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-xl overflow-hidden shadow-sm">
        <div className="flex border-b">
          <button 
            onClick={() => { setActiveTab('camera'); setScanResult(null); setScanError(null); }}
            className={`flex-1 py-4 flex items-center justify-center gap-2 font-medium ${
              activeTab === 'camera' 
                ? 'bg-background text-primary border-b-2 border-primary' 
                : 'text-muted-foreground hover:bg-muted/30 transition-colors'
            }`}
          >
            <Camera size={18} />
            Camera
          </button>
          <button 
            onClick={() => { setActiveTab('image'); setScanResult(null); setScanError(null); }}
            className={`flex-1 py-4 flex items-center justify-center gap-2 font-medium ${
              activeTab === 'image' 
                ? 'bg-background text-primary border-b-2 border-primary' 
                : 'text-muted-foreground hover:bg-muted/30 transition-colors'
            }`}
          >
            <ImageIcon size={18} />
            Upload Image
          </button>
        </div>

        <div className="p-8 flex flex-col items-center justify-center min-h-[400px]">
          {activeTab === 'camera' && (
            <div className="w-full max-w-md">
              <div id="qr-reader" className="w-full overflow-hidden rounded-xl border-2 border-dashed border-muted-foreground/30"></div>
              {scanResult && !isScanning && (
                <div className="text-center mt-4">
                  <button 
                    onClick={resetCamera} 
                    className="flex items-center justify-center gap-2 mx-auto text-primary hover:underline font-medium"
                  >
                    <RefreshCw size={16} /> Scan Again
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'image' && (
            <div className="w-full max-w-md aspect-square border-2 border-dashed rounded-xl flex flex-col items-center justify-center text-muted-foreground bg-muted/10 relative">
              <div id="image-qr-reader" className="hidden"></div>
              <ImageIcon size={48} className="mx-auto mb-4 opacity-50" />
              <p className="mb-4 text-center px-4">Upload an image containing a QR code</p>
              <label className="bg-primary text-primary-foreground px-4 py-2 rounded-md text-sm font-medium hover:bg-primary/90 transition-colors cursor-pointer">
                Select Image
                <input 
                  type="file" 
                  accept="image/*" 
                  onChange={handleFileUpload} 
                  className="hidden" 
                />
              </label>
            </div>
          )}

          {scanError && (
            <div className="mt-4 w-full max-w-md flex items-center gap-2 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-sm text-destructive">
              <AlertCircle size={16} className="flex-shrink-0" />
              <span>{scanError}</span>
            </div>
          )}
        </div>
      </div>

      {scanResult && (
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-xl p-6 shadow-sm space-y-4">
          <h3 className="font-semibold text-lg">Scan Result</h3>
          <div className="p-4 bg-muted rounded-lg break-all font-mono text-sm">
            {scanResult}
          </div>
          <div className="flex gap-3">
            <button onClick={handleCopy} className="flex-1 flex items-center justify-center gap-2 bg-secondary text-secondary-foreground py-2.5 rounded-lg font-medium hover:bg-secondary/80 transition-colors">
              {copied ? <Check size={18} className="text-brand-teal" /> : <Copy size={18} />}
              {copied ? 'Copied!' : 'Copy'}
            </button>
            {resultIsUrl ? (
              <a
                href={scanResult}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 flex items-center justify-center gap-2 bg-primary text-primary-foreground py-2.5 rounded-lg font-medium hover:bg-primary/90 transition-colors"
              >
                <ExternalLink size={18} />
                Open Link
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="flex-1 flex items-center justify-center gap-2 bg-muted text-muted-foreground py-2.5 rounded-lg font-medium cursor-not-allowed opacity-60"
                title="Scanned content is not an HTTP(S) URL"
              >
                <ExternalLink size={18} />
                Not a URL
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default QRScanner;
