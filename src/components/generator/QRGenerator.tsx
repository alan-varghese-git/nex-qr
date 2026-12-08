import { useState, useEffect, useRef, useMemo } from 'react';
import { Link as LinkIcon, Type, Wifi, Contact, Phone, Mail, FileDown, Loader2, Image as ImageIcon, Video as VideoIcon, UploadCloud, MapPin, CreditCard, MessageCircle, MessageSquare, FileCode2, AlertCircle, Copy, Check } from 'lucide-react';
import { nanoid } from 'nanoid';
import { isSupabaseConfigured, supabase } from '../../supabase';
import { AdvancedQRCode } from './AdvancedQRCode';
import QRCodeStyling, { type Options, type DotType, type CornerSquareType } from 'qr-code-styling';
import LZString from 'lz-string';
import { useAuth } from '../../contexts/AuthContext';

const MAX_STATIC_QR_BYTES = 2900;

const normalizeHttpUrl = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return '';
  return `https://${trimmed}`;
};

const QRGenerator = () => {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('url');

  // Text-based tab values kept independent so switching tabs does not leak stale values
  const [urlValue, setUrlValue] = useState('https://example.com');
  const [textValue, setTextValue] = useState('Hello World');
  const [codeValue, setCodeValue] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');

  // Specific states for forms
  const [wifiData, setWifiData] = useState({ ssid: '', password: '', encryption: 'WPA', hidden: false });
  const [emailData, setEmailData] = useState({ to: '', subject: '', body: '' });
  const [phoneData, setPhoneData] = useState('');
  const [smsData, setSmsData] = useState({ phone: '', message: '' });
  const [whatsappData, setWhatsappData] = useState({ phone: '', message: '' });
  const [vcardData, setVcardData] = useState({ fName: '', lName: '', phone: '', email: '', org: '' });
  const [locationData, setLocationData] = useState({ lat: '', lng: '' });
  const [paymentData, setPaymentData] = useState({ type: 'upi', id: '', amount: '', name: '' });

  const defaultFormat = useMemo(() => localStorage.getItem('defaultFormat') || 'png', []);

  // Customization state for qr-code-styling (initialized from user Settings defaults)
  const [styleOptions, setStyleOptions] = useState<Omit<Options, 'data'>>(() => {
    const fg = localStorage.getItem('defaultFgColor') || '#132228';
    const bg = localStorage.getItem('defaultBgColor') || '#F5EED2';
    return {
      width: 300,
      height: 300,
      margin: 10,
      qrOptions: { typeNumber: 0, mode: 'Byte', errorCorrectionLevel: 'L' },
      imageOptions: { hideBackgroundDots: true, imageSize: 0.4, margin: 10, crossOrigin: 'anonymous' },
      dotsOptions: { type: 'square', color: fg },
      backgroundOptions: { color: bg },
      cornersSquareOptions: { type: 'square', color: fg },
      cornersDotOptions: { type: 'square', color: fg },
    };
  });

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const logoObjectUrlRef = useRef<string | null>(null);

  // Dynamic QR state
  const [isCreatingDynamic, setIsCreatingDynamic] = useState(false);
  const [dynamicError, setDynamicError] = useState('');
  const [dynamicUrl, setDynamicUrl] = useState<string | null>(null);
  const [copiedDynamic, setCopiedDynamic] = useState(false);
  const [dynamicPassword, setDynamicPassword] = useState('');
  const [dynamicExpiresAt, setDynamicExpiresAt] = useState('');
  const [dynamicMaxScans, setDynamicMaxScans] = useState('');

  // Upload state
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const [codeFile, setCodeFile] = useState<{ name: string; size: number; ext: string } | null>(null);

  const qrRef = useRef<QRCodeStyling | null>(null);

  // Clean up object URLs and active uploads on unmount
  useEffect(() => {
    return () => {
      if (logoObjectUrlRef.current) URL.revokeObjectURL(logoObjectUrlRef.current);
      if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
      if (uploadXhrRef.current) uploadXhrRef.current.abort();
    };
  }, []);

  const tabs = [
    { id: 'url', label: 'URL', icon: <LinkIcon size={16} /> },
    { id: 'text', label: 'Text', icon: <Type size={16} /> },
    { id: 'code', label: 'Code', icon: <FileCode2 size={16} /> },
    { id: 'wifi', label: 'Wi-Fi', icon: <Wifi size={16} /> },
    { id: 'image', label: 'Image', icon: <ImageIcon size={16} /> },
    { id: 'video', label: 'Video', icon: <VideoIcon size={16} /> },
    { id: 'email', label: 'Email', icon: <Mail size={16} /> },
    { id: 'phone', label: 'Phone', icon: <Phone size={16} /> },
    { id: 'sms', label: 'SMS', icon: <MessageSquare size={16} /> },
    { id: 'whatsapp', label: 'WhatsApp', icon: <MessageCircle size={16} /> },
    { id: 'contact', label: 'Contact', icon: <Contact size={16} /> },
    { id: 'location', label: 'Location', icon: <MapPin size={16} /> },
    { id: 'payment', label: 'Payment', icon: <CreditCard size={16} /> },
  ];

  // Derive raw payload from the currently active tab without setState in effects
  const rawPayload = useMemo(() => {
    switch (activeTab) {
      case 'url':
        return urlValue;
      case 'text':
        return textValue;
      case 'code':
        return codeValue;
      case 'image':
      case 'video':
        return mediaUrl;
      case 'wifi': {
        const escape = (str: string) => str.replace(/([\\;:,])/g, '\\$1');
        const passwordPart = wifiData.encryption === 'nopass' ? '' : escape(wifiData.password);
        return `WIFI:T:${wifiData.encryption};S:${escape(wifiData.ssid)};P:${passwordPart};H:${wifiData.hidden};;`;
      }
      case 'email':
        return `mailto:${emailData.to}?subject=${encodeURIComponent(emailData.subject)}&body=${encodeURIComponent(emailData.body)}`;
      case 'phone':
        return phoneData ? `tel:${phoneData}` : '';
      case 'sms':
        return smsData.phone || smsData.message ? `smsto:${smsData.phone}:${smsData.message}` : '';
      case 'whatsapp':
        return whatsappData.phone
          ? `https://wa.me/${whatsappData.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(whatsappData.message)}`
          : '';
      case 'contact':
        return `BEGIN:VCARD\nVERSION:3.0\nN:${vcardData.lName};${vcardData.fName}\nFN:${vcardData.fName} ${vcardData.lName}\nORG:${vcardData.org}\nTEL:${vcardData.phone}\nEMAIL:${vcardData.email}\nEND:VCARD`;
      case 'location':
        return locationData.lat || locationData.lng ? `geo:${locationData.lat},${locationData.lng}` : '';
      case 'payment':
        if (!paymentData.id) return '';
        if (paymentData.type === 'upi') {
          const amountParam = paymentData.amount ? `&am=${encodeURIComponent(paymentData.amount)}` : '';
          return `upi://pay?pa=${encodeURIComponent(paymentData.id)}&pn=${encodeURIComponent(paymentData.name)}${amountParam}&cu=INR`;
        }
        return paymentData.amount
          ? `https://paypal.me/${encodeURIComponent(paymentData.id)}/${encodeURIComponent(paymentData.amount)}`
          : `https://paypal.me/${encodeURIComponent(paymentData.id)}`;
      default:
        return '';
    }
  }, [activeTab, urlValue, textValue, codeValue, mediaUrl, wifiData, emailData, phoneData, smsData, whatsappData, vcardData, locationData, paymentData]);

  // Derive final encoded data for the QR code (never double-wrap dynamicUrl)
  const { finalData, isOverflow } = useMemo(() => {
    if (dynamicUrl) {
      return { finalData: dynamicUrl, isOverflow: false };
    }

    let encoded = rawPayload || ' ';
    if (['text', 'code', 'image', 'video'].includes(activeTab) && rawPayload) {
      const compressed = LZString.compressToEncodedURIComponent(rawPayload);
      let url = `${window.location.origin}${window.location.pathname}#/view?type=${activeTab}&data=${compressed}`;
      if (activeTab === 'code' && codeFile) {
        url += `&file=${encodeURIComponent(codeFile.name)}`;
        url += `&lang=${encodeURIComponent(codeFile.ext.toLowerCase())}`;
      }
      encoded = url;
    }

    const byteLength = new TextEncoder().encode(encoded).length;
    if (byteLength > MAX_STATIC_QR_BYTES) {
      return { finalData: ' ', isOverflow: true };
    }
    return { finalData: encoded, isOverflow: false };
  }, [dynamicUrl, rawPayload, activeTab, codeFile]);

  const previewOptions: Options = useMemo(
    () => ({ ...styleOptions, data: finalData, width: 260, height: 260 }),
    [styleOptions, finalData]
  );

  const resetDynamicState = () => {
    if (dynamicUrl) setDynamicUrl(null);
    if (dynamicError) setDynamicError('');
    setCopiedDynamic(false);
  };

  const clearMediaPreview = () => {
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
    setPreviewUrl(null);
    setMediaUrl('');
    setUploadError('');
    setUploadingFile(false);
    setUploadProgress(0);
    if (uploadXhrRef.current) {
      uploadXhrRef.current.abort();
      uploadXhrRef.current = null;
    }
  };

  const handleTabChange = (nextTab: string) => {
    if (nextTab === activeTab) return;
    if (activeTab === 'image' || activeTab === 'video') {
      clearMediaPreview();
    }
    setActiveTab(nextTab);
    setDynamicUrl(null);
    setDynamicError('');
    setUploadError('');
    setCopiedDynamic(false);
  };

  const handleMakeDynamic = async () => {
    if (!isSupabaseConfigured) {
      setDynamicError('Dynamic QR codes require Supabase configuration (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY).');
      return;
    }

    let normalizedUrl: string | null = null;
    if (activeTab === 'url') {
      normalizedUrl = normalizeHttpUrl(rawPayload);
      if (!normalizedUrl) {
        setDynamicError('Please enter a valid http:// or https:// URL.');
        return;
      }
    }

    let parsedMaxScans: number | null = null;
    if (dynamicMaxScans.trim()) {
      const num = parseInt(dynamicMaxScans, 10);
      if (Number.isNaN(num) || num < 1) {
        setDynamicError('Max scan limit must be a positive number.');
        return;
      }
      parsedMaxScans = num;
    }

    setIsCreatingDynamic(true);
    setDynamicError('');
    setDynamicUrl(null);
    try {
      const short_id = nanoid(7);

      const { error } = await supabase.from('qrcodes').insert({
        short_id,
        user_id: user ? user.id : null,
        original_url: normalizedUrl,
        type: activeTab.toUpperCase(),
        data: activeTab !== 'url' ? { raw: rawPayload, file: codeFile?.name, lang: codeFile?.ext?.toLowerCase() } : null,
        scans: 0,
        analytics: [],
        password: dynamicPassword.trim() || null,
        expires_at: dynamicExpiresAt ? new Date(dynamicExpiresAt).toISOString() : null,
        max_scans: parsedMaxScans,
        is_locked: false,
      });

      if (error) throw error;

      setDynamicUrl(`${window.location.origin}${window.location.pathname}#/${short_id}`);
    } catch (error) {
      console.error(error);
      setDynamicError('Failed to create dynamic QR code. Please check your connection and permissions.');
    } finally {
      setIsCreatingDynamic(false);
    }
  };

  const handleDownload = (ext: 'png' | 'svg' | 'jpeg' | 'webp') => {
    if (isOverflow) return;
    if (qrRef.current) {
      qrRef.current.download({ extension: ext, name: 'nexqr' });
    }
  };

  const handleCopyDynamicUrl = async () => {
    if (!dynamicUrl) return;
    try {
      await navigator.clipboard.writeText(dynamicUrl);
      setCopiedDynamic(true);
      window.setTimeout(() => setCopiedDynamic(false), 2000);
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (logoObjectUrlRef.current) URL.revokeObjectURL(logoObjectUrlRef.current);
      const url = URL.createObjectURL(file);
      logoObjectUrlRef.current = url;
      setStyleOptions((prev) => ({ ...prev, image: url }));
      setLogoFile(file);
    }
  };

  const handleRemoveLogo = () => {
    if (logoObjectUrlRef.current) {
      URL.revokeObjectURL(logoObjectUrlRef.current);
      logoObjectUrlRef.current = null;
    }
    setLogoFile(null);
    setStyleOptions((prev) => ({ ...prev, image: undefined }));
  };

  const updatePatternColor = (color: string) => {
    setStyleOptions((prev) => ({
      ...prev,
      dotsOptions: { ...prev.dotsOptions, color },
      cornersSquareOptions: { ...prev.cornersSquareOptions, color },
      cornersDotOptions: { ...prev.cornersDotOptions, color },
    }));
  };

  const updateDotStyle = (type: DotType) => {
    setStyleOptions((prev) => ({ ...prev, dotsOptions: { ...prev.dotsOptions, type } }));
  };

  const updateCornerStyle = (type: CornerSquareType) => {
    setStyleOptions((prev) => ({ ...prev, cornersSquareOptions: { ...prev.cornersSquareOptions, type } }));
  };

  const exportButtons: Array<{ ext: 'png' | 'svg' | 'jpeg' | 'webp'; label: string }> = [
    { ext: 'png', label: 'PNG' },
    { ext: 'svg', label: 'SVG' },
    { ext: 'jpeg', label: 'JPG' },
    { ext: 'webp', label: 'WEBP' },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-8">
      {/* Left Column: Input Form & Customization */}
      <div className="xl:col-span-8 space-y-6">
        
        {/* Data Input Section */}
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-xl overflow-hidden shadow-sm">
          <div className="flex overflow-x-auto border-b bg-muted/30 hide-scrollbar p-2 gap-2">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap
                  ${activeTab === tab.id ? 'bg-background text-primary shadow-sm border' : 'text-muted-foreground hover:bg-background/50 border border-transparent'}`}
              >
                {tab.icon} {tab.label}
              </button>
            ))}
          </div>

          <div className="p-6 space-y-4">
            {/* Input fields based on activeTab */}
            {activeTab === 'url' && (
              <div className="space-y-2">
                <label className="block text-sm font-medium">Website URL</label>
                <input 
                  type="url" 
                  value={urlValue} 
                  onChange={(e) => { setUrlValue(e.target.value); resetDynamicState(); }} 
                  className="w-full p-3 border rounded-xl bg-muted/30 dark:bg-black/20 dark:border-white/10 dark:text-white dark:placeholder:text-white/40 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" 
                  autoComplete="off" 
                  data-form-type="other"
                  spellCheck="false" 
                  placeholder="https://..." 
                />
              </div>
            )}
            
            {activeTab === 'text' && (
              <div className="space-y-2">
                <label className="block text-sm font-medium">Text Content</label>
                <textarea
                  rows={4}
                  value={textValue}
                  onChange={(e) => { setTextValue(e.target.value); resetDynamicState(); }}
                  className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm"
                  autoComplete="off"
                  spellCheck="false"
                />
              </div>
            )}

            {activeTab === 'code' && (
              <div className="space-y-4">
                <div className="border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center bg-muted/20 relative group overflow-hidden">
                  <input 
                    type="file" 
                    accept=".c,.h,.cpp,.cc,.cxx,.hpp,.hxx,.java,.kt,.scala,.py,.rb,.pl,.lua,.js,.ts,.html,.htm,.css,.json,.xml,.yaml,.yml,.cs,.vb,.go,.rs,.dart,.swift,.sql,.r,.m,.sh,.ps1,.asm,.s,.pas,.f,.f90,.cob,.cbl,.lisp,.lsp,.l,.txt,.jsx,.tsx" 
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" 
                    title=""
                    onChange={(e) => {
                      const input = e.target;
                      const file = input.files?.[0];
                      if (!file) return;
                      setUploadError('');

                      const maxSize = 5 * 1024 * 1024; // 5MB
                      if (file.size > maxSize) {
                        setUploadError('File size exceeds 5MB limit.');
                        input.value = '';
                        return;
                      }

                      const ext = file.name.split('.').pop()?.toLowerCase();
                      const allowedExts = ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hxx', 'java', 'kt', 'scala', 'py', 'rb', 'pl', 'lua', 'js', 'ts', 'html', 'htm', 'css', 'json', 'xml', 'yaml', 'yml', 'cs', 'vb', 'go', 'rs', 'dart', 'swift', 'sql', 'r', 'm', 'sh', 'ps1', 'asm', 's', 'pas', 'f', 'f90', 'cob', 'cbl', 'lisp', 'lsp', 'l', 'txt', 'jsx', 'tsx'];
                      if (!ext || !allowedExts.includes(ext)) {
                        setUploadError(`Invalid file type. Allowed: ${allowedExts.join(', ')}`);
                        input.value = '';
                        return;
                      }

                      const reader = new FileReader();
                      reader.onload = (event) => {
                        if (typeof event.target?.result === 'string') {
                          setCodeValue(event.target.result);
                          setCodeFile({ name: file.name, size: file.size, ext: ext.toUpperCase() });
                          resetDynamicState();
                        }
                      };
                      reader.onerror = () => {
                        setUploadError('Error reading file.');
                      };
                      reader.readAsText(file);
                    }} 
                  />
                  <div className="flex flex-col items-center pointer-events-none">
                    {codeFile ? (
                      <>
                        <FileCode2 className="w-10 h-10 text-primary mb-3" />
                        <span className="text-sm font-semibold">{codeFile.name}</span>
                        <span className="text-xs font-mono text-muted-foreground mt-1">
                          {codeFile.ext} &middot; {(codeFile.size / 1024).toFixed(1)} KB
                        </span>
                        <span className="text-xs text-primary mt-3 group-hover:underline">Click or drag to replace</span>
                      </>
                    ) : (
                      <>
                        <UploadCloud className="w-10 h-10 text-muted-foreground mb-3 group-hover:text-primary transition-colors" />
                        <span className="text-sm font-medium">Drag &amp; drop source code or click to browse</span>
                        <span className="text-xs text-muted-foreground mt-1">.c, .java, .py, .js, .html, .txt and more (Max 5MB)</span>
                      </>
                    )}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Or paste code directly</label>
                  <textarea
                    rows={4}
                    value={codeValue}
                    onChange={(e) => {
                      setCodeValue(e.target.value);
                      if (!e.target.value) setCodeFile(null);
                      resetDynamicState();
                    }}
                    placeholder="Paste source code here..."
                    className="w-full p-3 border rounded-xl bg-background/50 text-foreground font-mono text-sm hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm"
                    spellCheck="false"
                  />
                </div>
                {uploadError && (
                  <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg border border-destructive/20">
                    <AlertCircle size={14} className="flex-shrink-0" />
                    <span>{uploadError}</span>
                  </div>
                )}
              </div>
            )}

            {(activeTab === 'image' || activeTab === 'video') && (
              <div className="space-y-3">
                <div className="border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center bg-muted/20 relative">
                  <input
                    type="file"
                    accept={activeTab === 'image' ? 'image/*' : 'video/*'}
                    className="hidden"
                    id="file-upload"
                    onChange={(e) => {
                      const input = e.target;
                      const file = input.files?.[0];
                      if (!file) return;

                      setUploadError('');
                      resetDynamicState();

                      if (previewObjectUrlRef.current) {
                        URL.revokeObjectURL(previewObjectUrlRef.current);
                      }
                      const objectUrl = URL.createObjectURL(file);
                      previewObjectUrlRef.current = objectUrl;
                      setPreviewUrl(objectUrl);

                      setUploadingFile(true);
                      setUploadProgress(0);

                      try {
                        const formData = new FormData();
                        formData.append('file', file);

                        if (uploadXhrRef.current) {
                          uploadXhrRef.current.abort();
                        }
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
                              setMediaUrl(directUrl);
                            } catch (parseErr) {
                              console.error('Upload parse error:', parseErr);
                              setUploadError('Failed to parse upload response.');
                            }
                          } else {
                            setUploadError(`Upload failed with status: ${xhr.status}`);
                            setPreviewUrl(null);
                          }
                        };

                        xhr.onerror = () => {
                          uploadXhrRef.current = null;
                          setUploadingFile(false);
                          setPreviewUrl(null);
                          input.value = '';
                          setUploadError('Upload failed. Please check your connection.');
                        };

                        xhr.send(formData);
                      } catch (err: unknown) {
                        console.error('Upload setup error:', err);
                        setUploadError(`Upload setup failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
                        setUploadingFile(false);
                        setPreviewUrl(null);
                        input.value = '';
                      }
                    }}
                  />
                  
                  {previewUrl && (
                    <div className="mb-4 relative w-24 h-24 rounded-lg overflow-hidden border shadow-sm flex-shrink-0">
                      {activeTab === 'image' ? (
                        <img src={previewUrl} alt="Preview" className="w-full h-full object-cover" />
                      ) : (
                        <video src={previewUrl} className="w-full h-full object-cover" muted loop autoPlay />
                      )}
                    </div>
                  )}
                  
                  <label htmlFor="file-upload" className={`cursor-pointer flex flex-col items-center ${uploadingFile ? 'pointer-events-none opacity-50' : ''}`}>
                    {!previewUrl && <UploadCloud className="w-10 h-10 text-muted-foreground mb-3" />}
                    <span className="text-sm font-medium">{uploadingFile ? `Uploading... ${Math.round(uploadProgress)}%` : (previewUrl ? 'Change file' : 'Click to select file')}</span>
                  </label>
                  
                  {uploadingFile && (
                    <div className="w-full max-w-xs mt-4 bg-muted rounded-full h-2 overflow-hidden border">
                      <div className="bg-primary h-full transition-all duration-300 ease-out" style={{ width: `${uploadProgress}%` }}></div>
                    </div>
                  )}
                </div>
                {uploadError && (
                  <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg border border-destructive/20">
                    <AlertCircle size={14} className="flex-shrink-0" />
                    <span>{uploadError}</span>
                  </div>
                )}
              </div>
            )}
            
            {activeTab === 'wifi' && (
              <div className="space-y-4">
                <input type="text" value={wifiData.ssid} onChange={e => { setWifiData({...wifiData, ssid: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Network Name (SSID)" />
                {wifiData.encryption !== 'nopass' && (
                  <input type="password" value={wifiData.password} onChange={e => { setWifiData({...wifiData, password: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="new-password" spellCheck="false" placeholder="Password" />
                )}
                <select value={wifiData.encryption} onChange={e => { setWifiData({...wifiData, encryption: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off">
                  <option value="WPA" className="bg-background text-foreground">WPA/WPA2</option>
                  <option value="WEP" className="bg-background text-foreground">WEP</option>
                  <option value="nopass" className="bg-background text-foreground">None</option>
                </select>
                <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wifiData.hidden}
                    onChange={e => { setWifiData({...wifiData, hidden: e.target.checked}); resetDynamicState(); }}
                    className="w-4 h-4 rounded"
                  />
                  Hidden network
                </label>
              </div>
            )}
            
            {activeTab === 'payment' && (
              <div className="space-y-4">
                <select value={paymentData.type} onChange={e => { setPaymentData({...paymentData, type: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off">
                  <option value="upi" className="bg-background text-foreground">UPI</option>
                  <option value="paypal" className="bg-background text-foreground">PayPal</option>
                </select>
                <input type="text" value={paymentData.id} onChange={e => { setPaymentData({...paymentData, id: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder={paymentData.type === 'upi' ? 'UPI ID (e.g. name@bank)' : 'PayPal Username'} />
                <input type="text" value={paymentData.name} onChange={e => { setPaymentData({...paymentData, name: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Payee Name" />
                <input type="number" min="0" step="any" value={paymentData.amount} onChange={e => { setPaymentData({...paymentData, amount: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" placeholder="Amount (Optional)" />
              </div>
            )}

            {(activeTab === 'whatsapp' || activeTab === 'sms') && (
              <div className="space-y-4">
                <input
                  type="tel"
                  value={activeTab === 'sms' ? smsData.phone : whatsappData.phone}
                  onChange={(e) => {
                    if (activeTab === 'sms') {
                      setSmsData({ ...smsData, phone: e.target.value });
                    } else {
                      setWhatsappData({ ...whatsappData, phone: e.target.value });
                    }
                    resetDynamicState();
                  }}
                  className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm"
                  autoComplete="off"
                  spellCheck="false"
                  placeholder="Phone Number with Country Code"
                />
                <textarea
                  value={activeTab === 'sms' ? smsData.message : whatsappData.message}
                  onChange={(e) => {
                    if (activeTab === 'sms') {
                      setSmsData({ ...smsData, message: e.target.value });
                    } else {
                      setWhatsappData({ ...whatsappData, message: e.target.value });
                    }
                    resetDynamicState();
                  }}
                  className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm"
                  autoComplete="off"
                  spellCheck="false"
                  placeholder="Message..."
                />
              </div>
            )}
            
            {activeTab === 'location' && (
              <div className="space-y-4">
                <input type="number" step="any" value={locationData.lat} onChange={e => { setLocationData({...locationData, lat: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" placeholder="Latitude (e.g., 40.7128)" />
                <input type="number" step="any" value={locationData.lng} onChange={e => { setLocationData({...locationData, lng: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" placeholder="Longitude (e.g., -74.0060)" />
              </div>
            )}

            {activeTab === 'email' && (
              <div className="space-y-4">
                <input type="email" value={emailData.to} onChange={e => { setEmailData({...emailData, to: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="hello@example.com" />
                <input type="text" value={emailData.subject} onChange={e => { setEmailData({...emailData, subject: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Subject" />
                <textarea value={emailData.body} onChange={e => { setEmailData({...emailData, body: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Message..." />
              </div>
            )}

            {activeTab === 'phone' && (
              <div className="space-y-4">
                <input type="tel" value={phoneData} onChange={e => { setPhoneData(e.target.value); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Phone Number" />
              </div>
            )}

            {activeTab === 'contact' && (
              <div className="grid grid-cols-2 gap-4">
                <input type="text" value={vcardData.fName} onChange={e => { setVcardData({...vcardData, fName: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="First Name" />
                <input type="text" value={vcardData.lName} onChange={e => { setVcardData({...vcardData, lName: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Last Name" />
                <input type="text" value={vcardData.org} onChange={e => { setVcardData({...vcardData, org: e.target.value}); resetDynamicState(); }} className="col-span-2 w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Company / Organization" />
                <input type="tel" value={vcardData.phone} onChange={e => { setVcardData({...vcardData, phone: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Phone Number" />
                <input type="email" value={vcardData.email} onChange={e => { setVcardData({...vcardData, email: e.target.value}); resetDynamicState(); }} className="w-full p-3 border rounded-xl bg-background/50 text-foreground hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/20 outline-none transition-colors shadow-sm" autoComplete="off" spellCheck="false" placeholder="Email Address" />
              </div>
            )}
          </div>
        </div>

        {/* Customization Section */}
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-xl p-5 shadow-sm space-y-5">
          <div className="flex items-center gap-2 pb-3 border-b">
            <div className="w-1 h-4 bg-primary rounded-full"></div>
            <h3 className="font-semibold">Design &amp; Customization</h3>
          </div>

          {/* Colors — Swatch tiles */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Colors</p>
            <div className="grid grid-cols-2 gap-3">
              <label className="relative group cursor-pointer">
                <input
                  type="color"
                  value={styleOptions.dotsOptions?.color}
                  onChange={e => updatePatternColor(e.target.value)}
                  className="sr-only"
                />
                <div className="flex items-center gap-2.5 border-2 rounded-xl p-2.5 bg-muted/30 hover:border-primary/60 transition-all group-hover:shadow-sm">
                  <span
                    className="w-8 h-8 rounded-lg border shadow-inner flex-shrink-0 ring-2 ring-black/10"
                    style={{ background: styleOptions.dotsOptions?.color }}
                  />
                  <div>
                    <p className="text-xs font-semibold">Pattern</p>
                    <p className="text-[10px] text-muted-foreground font-mono uppercase">{styleOptions.dotsOptions?.color}</p>
                  </div>
                  <span className="ml-auto text-[10px] text-muted-foreground">Click</span>
                </div>
              </label>

              <label className="relative group cursor-pointer">
                <input
                  type="color"
                  value={styleOptions.backgroundOptions?.color}
                  onChange={e => setStyleOptions(p => ({ ...p, backgroundOptions: { ...p.backgroundOptions, color: e.target.value } }))}
                  className="sr-only"
                />
                <div className="flex items-center gap-2.5 border-2 rounded-xl p-2.5 bg-muted/30 hover:border-primary/60 transition-all group-hover:shadow-sm">
                  <span
                    className="w-8 h-8 rounded-lg border shadow-inner flex-shrink-0 ring-2 ring-black/10"
                    style={{ background: styleOptions.backgroundOptions?.color }}
                  />
                  <div>
                    <p className="text-xs font-semibold">Background</p>
                    <p className="text-[10px] text-muted-foreground font-mono uppercase">{styleOptions.backgroundOptions?.color}</p>
                  </div>
                  <span className="ml-auto text-[10px] text-muted-foreground">Click</span>
                </div>
              </label>
            </div>

            {/* Quick Palette */}
            <div className="flex items-center gap-2 pt-1">
              <span className="text-[10px] text-muted-foreground mr-1">Quick palette:</span>
              {['#132228', '#589C80', '#B47B0E', '#0F766E', '#1E3A5F', '#7C3AED', '#BE123C'].map(c => (
                <button
                  key={c}
                  onClick={() => updatePatternColor(c)}
                  className={`w-5 h-5 rounded-full border-2 transition-transform hover:scale-110 ${
                    styleOptions.dotsOptions?.color === c ? 'border-primary scale-110 ring-2 ring-primary/30' : 'border-transparent'
                  }`}
                  style={{ background: c }}
                  title={c}
                  aria-label={`Set pattern color to ${c}`}
                />
              ))}
            </div>
          </div>

          {/* Pattern Style */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Pattern Style</p>
            <div className="grid grid-cols-5 gap-2">
              {([
                { id: 'square', icon: '▪', label: 'Square' },
                { id: 'dots', icon: '●', label: 'Dots' },
                { id: 'rounded', icon: '▸', label: 'Round' },
                { id: 'classy', icon: '◆', label: 'Classy' },
                { id: 'extra-rounded', icon: '◉', label: 'Soft' },
              ] as Array<{ id: DotType; icon: string; label: string }>).map(({ id, icon, label }) => (
                <button
                  key={id}
                  onClick={() => updateDotStyle(id)}
                  className={`flex flex-col items-center gap-1 py-2.5 px-1 rounded-xl border-2 text-center transition-all ${
                    styleOptions.dotsOptions?.type === id
                      ? 'border-primary bg-primary/10 text-primary shadow-sm shadow-primary/20'
                      : 'border-border bg-muted/20 hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
                  }`}
                >
                  <span className="text-base leading-none">{icon}</span>
                  <span className="text-[10px] font-medium">{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Eye Frame Style */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Eye Frame Style</p>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'square', icon: '◻', label: 'Square' },
                { id: 'dot', icon: '○', label: 'Dot' },
                { id: 'extra-rounded', icon: '▢', label: 'Rounded' },
              ] as Array<{ id: CornerSquareType; icon: string; label: string }>).map(({ id, icon, label }) => (
                <button
                  key={id}
                  onClick={() => updateCornerStyle(id)}
                  className={`flex flex-col items-center gap-1 py-2.5 rounded-xl border-2 transition-all ${
                    styleOptions.cornersSquareOptions?.type === id
                      ? 'border-primary bg-primary/10 text-primary shadow-sm shadow-primary/20'
                      : 'border-border bg-muted/20 hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
                  }`}
                >
                  <span className="text-base leading-none">{icon}</span>
                  <span className="text-[10px] font-medium">{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Logo Upload */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Center Logo</p>
            <label className="flex items-center gap-3 border-2 border-dashed rounded-xl p-3 cursor-pointer hover:border-primary/50 hover:bg-muted/20 transition-all group">
              <div className="w-10 h-10 rounded-lg bg-muted/50 flex items-center justify-center text-muted-foreground group-hover:text-primary transition-colors text-xl">
                {logoFile ? '🖼' : '+'}
              </div>
              <div>
                <p className="text-sm font-medium">{logoFile ? logoFile.name : 'Upload Logo'}</p>
                <p className="text-xs text-muted-foreground">{logoFile ? 'Click to change' : 'PNG or SVG recommended'}</p>
              </div>
              <input type="file" accept="image/*" onChange={handleLogoUpload} className="sr-only" />
            </label>
            {logoFile && (
              <button onClick={handleRemoveLogo} className="text-xs text-destructive hover:underline">✕ Remove Logo</button>
            )}
          </div>
        </div>
      </div>

      {/* Right Column: Preview & Actions */}
      <div className="xl:col-span-4">
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-xl shadow-sm sticky top-20 flex flex-col overflow-hidden">
          {/* Preview Header */}
          <div className="px-4 pt-4 pb-3 flex items-center justify-between border-b">
            <h3 className="font-semibold text-sm">Live Preview</h3>
            <span className="text-[11px] font-mono text-brand-teal">Instant</span>
          </div>

          {/* QR Display */}
          <div className="px-4 py-4 flex flex-col items-center justify-center">
            {isOverflow ? (
              <div className="w-[260px] h-[260px] rounded-xl border border-brand-gold/40 bg-brand-gold/10 flex flex-col items-center justify-center p-5 text-center space-y-2">
                <AlertCircle className="w-8 h-8 text-brand-gold" />
                <p className="text-sm font-semibold text-foreground">Content too large for static QR</p>
                <p className="text-xs text-muted-foreground">Shorten the text/code or click &ldquo;Make Dynamic&rdquo; below to store it online.</p>
              </div>
            ) : (
              <div
                className="rounded-xl border shadow-sm flex justify-center items-center p-2 transition-colors"
                style={{ backgroundColor: styleOptions.backgroundOptions?.color ?? '#F5EED2' }}
              >
                <AdvancedQRCode options={previewOptions} qrCodeRef={qrRef} />
              </div>
            )}
          </div>

          {/* Download Grid */}
          <div className="px-4 pb-4 space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">Export</p>
            <div className="grid grid-cols-2 gap-2">
              {exportButtons.map(({ ext, label }) => {
                const isPrimary = ext === defaultFormat;
                return (
                  <button
                    key={ext}
                    onClick={() => handleDownload(ext)}
                    disabled={isOverflow}
                    className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all active:scale-95 disabled:opacity-50 ${
                      isPrimary
                        ? 'bg-primary text-primary-foreground hover:bg-primary/90 hover:shadow-md hover:shadow-primary/25'
                        : 'bg-secondary text-secondary-foreground hover:bg-muted hover:shadow-sm'
                    }`}
                  >
                    <span>{label}</span> <FileDown size={15} className="opacity-75 group-hover:opacity-100" />
                  </button>
                );
              })}
            </div>
          </div>
          
          <div className="w-full p-4 text-center border-t">
            {dynamicUrl ? (
              <div className="p-3 bg-brand-teal/10 text-brand-teal rounded-lg text-sm font-medium border border-brand-teal/25 space-y-2">
                <p>Success! QR is now Dynamic.</p>
                <div className="flex items-center gap-1.5 bg-background/80 text-foreground p-1.5 rounded border text-xs">
                  <span className="truncate flex-1 font-mono text-left">{dynamicUrl}</span>
                  <button
                    type="button"
                    onClick={handleCopyDynamicUrl}
                    className="p-1 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                    title="Copy dynamic link"
                  >
                    {copiedDynamic ? <Check size={14} className="text-brand-teal" /> : <Copy size={14} />}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <details className="text-left bg-muted/40 rounded-lg p-2.5 text-xs">
                  <summary className="font-medium cursor-pointer text-muted-foreground hover:text-foreground">
                    ⚡ Dynamic Options (Password, Expiry...)
                  </summary>
                  <div className="mt-3 space-y-2 pt-2 border-t">
                    <div>
                      <label className="block text-[11px] font-medium text-muted-foreground">Password Lock</label>
                      <input
                        type="password"
                        placeholder="Optional Password"
                        value={dynamicPassword}
                        onChange={(e) => setDynamicPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border text-xs bg-muted/30 dark:bg-black/20 dark:border-white/10 dark:text-white dark:placeholder:text-white/40 text-foreground mt-1 focus:ring-2 focus:ring-primary/20 outline-none transition-colors" 
                        autoComplete="new-password" 
                        data-form-type="other"
                        spellCheck="false"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-muted-foreground">Expiration Date</label>
                      <input
                        type="datetime-local"
                        value={dynamicExpiresAt}
                        onChange={(e) => setDynamicExpiresAt(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border text-xs bg-muted/30 dark:bg-black/20 dark:border-white/10 dark:text-white dark:placeholder:text-white/40 text-foreground mt-1 focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                        autoComplete="off"
                        data-form-type="other"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-muted-foreground">Max Scan Limit</label>
                      <input
                        type="number"
                        min="1"
                        placeholder="e.g. 100"
                        value={dynamicMaxScans}
                        onChange={(e) => setDynamicMaxScans(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border text-xs bg-muted/30 dark:bg-black/20 dark:border-white/10 dark:text-white dark:placeholder:text-white/40 text-foreground mt-1 focus:ring-2 focus:ring-primary/20 outline-none transition-colors" 
                        autoComplete="off" 
                        data-form-type="other"
                      />
                    </div>
                  </div>
                </details>

                <button 
                  onClick={handleMakeDynamic}
                  disabled={isCreatingDynamic || !rawPayload.trim() || uploadingFile}
                  className="w-full flex items-center justify-center gap-2 bg-foreground text-background py-2.5 rounded-lg font-medium hover:bg-foreground/90 transition-colors disabled:opacity-50"
                >
                  {isCreatingDynamic && <Loader2 className="animate-spin" size={16} />}
                  Make Dynamic
                </button>
                {dynamicError && (
                  <p className="text-xs text-destructive mt-2">{dynamicError}</p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default QRGenerator;
