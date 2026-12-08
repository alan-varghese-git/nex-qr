import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import LZString from 'lz-string';
import { Highlight, themes } from 'prism-react-renderer';
import ReactMarkdown from 'react-markdown';
import { Copy, Check, Download, AlertTriangle } from 'lucide-react';

const isSafeMediaUrl = (url: string, type: 'image' | 'video'): boolean => {
  const trimmed = url.trim();
  if (type === 'image' && /^data:image\/(png|jpeg|jpg|gif|webp|bmp);base64,/i.test(trimmed)) {
    return true;
  }
  if (type === 'video' && /^data:video\/(mp4|webm|ogg);base64,/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const LANG_MAP: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  rb: 'ruby',
  cs: 'csharp',
  sh: 'bash',
  ps1: 'powershell',
  kt: 'kotlin',
  rs: 'rust',
  yml: 'yaml',
  htm: 'html',
  cxx: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  hxx: 'cpp',
  h: 'c',
  pl: 'perl',
};

const Viewer = () => {
  const [searchParams] = useSearchParams();
  const [copied, setCopied] = useState(false);

  const type = searchParams.get('type');
  const rawData = searchParams.get('data');
  const filename = searchParams.get('file') || 'download';
  const ext = searchParams.get('lang') || 'txt';

  const prismLang = LANG_MAP[ext] || ext;

  const { decodedData, error } = useMemo(() => {
    if (!rawData) {
      return { decodedData: null as string | null, error: 'No data provided in URL.' };
    }
    try {
      const decompressed = LZString.decompressFromEncodedURIComponent(rawData);
      if (decompressed === null) {
        return { decodedData: decodeURIComponent(rawData), error: null as string | null };
      }
      return { decodedData: decompressed, error: null as string | null };
    } catch (err) {
      console.error('Decompression error', err);
      return { decodedData: null as string | null, error: 'Failed to decode payload.' };
    }
  }, [rawData]);

  const mediaUrlValid = useMemo(() => {
    if (decodedData === null) return false;
    if (type === 'image') return isSafeMediaUrl(decodedData, 'image');
    if (type === 'video') return isSafeMediaUrl(decodedData, 'video');
    return true;
  }, [decodedData, type]);

  const handleCopy = async () => {
    if (decodedData === null) return;
    try {
      await navigator.clipboard.writeText(decodedData);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Clipboard write failed:', err);
    }
  };

  const handleDownload = () => {
    if (decodedData === null) return;

    if (type === 'image' || type === 'video') {
      if (!mediaUrlValid) return;
      const a = document.createElement('a');
      a.href = decodedData;
      a.download = filename;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    const blob = new Blob([decodedData], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;

    let fileExt = '.txt';
    if (type === 'code') {
      if (filename && filename !== 'download') fileExt = '';
      else fileExt = `.${ext || 'txt'}`;
    } else if (type === 'text' || type === 'markdown') {
      fileExt = '.md';
    }

    a.download = filename.includes('.') ? filename : filename + fileExt;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (error || decodedData === null) {
    return (
      <div className="flex flex-col items-center justify-center p-8 bg-destructive/10 border border-destructive/20 rounded-xl mt-8">
        <AlertTriangle className="text-destructive mb-4" size={48} />
        <h2 className="text-xl font-bold mb-2">Decoding Error</h2>
        <p className="text-muted-foreground">{error || 'Failed to decode payload.'}</p>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 mt-4">
      <div className="flex items-center justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold capitalize">{type || 'Content'} Viewer</h1>
          <p className="text-sm text-muted-foreground">Decoded payload from QR Code</p>
        </div>
        
        <div className="flex gap-2">
          <button 
            onClick={handleCopy}
            className="flex items-center gap-2 bg-secondary text-secondary-foreground hover:bg-muted px-4 py-2 rounded-lg font-medium transition-colors"
          >
            {copied ? <Check size={16} className="text-brand-teal" /> : <Copy size={16} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button 
            onClick={handleDownload}
            disabled={(type === 'image' || type === 'video') && !mediaUrlValid}
            className="flex items-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-lg font-medium transition-colors disabled:opacity-50"
          >
            <Download size={16} /> Download
          </button>
        </div>
      </div>

      <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-xl overflow-hidden shadow-sm">
        {type === 'code' ? (
          <div className="overflow-x-auto text-sm">
            <Highlight
              theme={themes.vsDark}
              code={decodedData}
              language={prismLang as never}
            >
              {({ className, style, tokens, getLineProps, getTokenProps }) => (
                <pre style={style} className={`p-6 ${className}`}>
                  {tokens.map((line, i) => (
                    <div key={i} {...getLineProps({ line })}>
                      <span className="inline-block w-8 text-right opacity-50 select-none mr-4">{i + 1}</span>
                      {line.map((token, key) => (
                        <span key={key} {...getTokenProps({ token })} />
                      ))}
                    </div>
                  ))}
                </pre>
              )}
            </Highlight>
          </div>
        ) : type === 'text' || type === 'markdown' ? (
          <div className="p-6 space-y-3 text-sm leading-relaxed break-words">
            <ReactMarkdown
              components={{
                h1: ({ children }) => <h1 className="text-2xl font-bold mt-4 mb-2">{children}</h1>,
                h2: ({ children }) => <h2 className="text-xl font-bold mt-4 mb-2">{children}</h2>,
                h3: ({ children }) => <h3 className="text-lg font-semibold mt-3 mb-1">{children}</h3>,
                p: ({ children }) => <p className="whitespace-pre-wrap">{children}</p>,
                ul: ({ children }) => <ul className="list-disc pl-6 space-y-1">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal pl-6 space-y-1">{children}</ol>,
                code: ({ children }) => <code className="bg-muted px-1.5 py-0.5 rounded font-mono text-xs">{children}</code>,
                pre: ({ children }) => <pre className="bg-muted p-4 rounded-lg overflow-x-auto font-mono text-xs">{children}</pre>,
                blockquote: ({ children }) => <blockquote className="border-l-4 border-primary/40 pl-4 italic text-muted-foreground">{children}</blockquote>,
                a: ({ href, children }) => (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline hover:opacity-80">
                    {children}
                  </a>
                ),
              }}
            >
              {decodedData}
            </ReactMarkdown>
          </div>
        ) : type === 'image' ? (
          <div className="p-6 flex justify-center bg-muted/20">
            {mediaUrlValid ? (
              <img src={decodedData} alt="Decoded" className="max-w-full rounded-lg shadow-sm" />
            ) : (
              <p className="text-sm text-destructive">Invalid or unsupported image URL.</p>
            )}
          </div>
        ) : type === 'video' ? (
          <div className="p-6 flex justify-center bg-muted/20">
            {mediaUrlValid ? (
              <video src={decodedData} controls className="max-w-full rounded-lg shadow-sm" />
            ) : (
              <p className="text-sm text-destructive">Invalid or unsupported video URL.</p>
            )}
          </div>
        ) : (
          <div className="p-6">
            <p className="whitespace-pre-wrap font-mono text-sm">{decodedData}</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default Viewer;
