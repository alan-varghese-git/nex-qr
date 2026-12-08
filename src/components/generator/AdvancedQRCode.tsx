import { useEffect, useRef, useState } from 'react';
import QRCodeStyling, { type Options } from 'qr-code-styling';

interface AdvancedQRCodeProps {
  options: Options;
  qrCodeRef?: React.MutableRefObject<QRCodeStyling | null>;
}

export const AdvancedQRCode = ({ options, qrCodeRef }: AdvancedQRCodeProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [qrCode] = useState<QRCodeStyling>(() => new QRCodeStyling({ ...options, data: options.data || ' ' }));

  useEffect(() => {
    const container = ref.current;
    if (container) {
      container.innerHTML = ''; // Clear previous renders in dev mode strict mode
      qrCode.append(container);
    }
    return () => {
      if (container) {
        container.innerHTML = '';
      }
    };
  }, [qrCode]);

  useEffect(() => {
    try {
      qrCode.update(options);
    } catch (err) {
      console.error('Failed to render QR code:', err);
    }
  }, [qrCode, options]);

  useEffect(() => {
    if (qrCodeRef) {
      qrCodeRef.current = qrCode;
    }
  }, [qrCode, qrCodeRef]);

  return <div ref={ref} />;
};
