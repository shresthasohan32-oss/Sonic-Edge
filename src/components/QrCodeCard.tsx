import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export const SHARED_APP_URL =
  'https://ais-pre-63ekfcbmvculm7wruokflu-707083037206.asia-east1.run.app';

export function getShareableBaseUrl(): string {
  if (typeof window === 'undefined') return SHARED_APP_URL;
  return window.location.origin;
}

interface QrCodeCardProps {
  value: string;
  size?: number;
  label?: string;
}

export function QrCodeCard({ value, size = 168, label }: QrCodeCardProps) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#040914',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div className="flex flex-col items-center gap-2">
      <div
        className="rounded-xl bg-white p-2 border border-[#00D4FF]/40 flex items-center justify-center shrink-0"
        style={{ width: `${size + 16}px`, height: `${size + 16}px` }}
      >
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={label || 'QR code'}
            width={size}
            height={size}
            className="block rounded-md"
          />
        ) : (
          <span className="text-[11px] text-slate-500">Generating QR...</span>
        )}
      </div>
      {label && <span className="text-[11px] text-slate-400 text-center">{label}</span>}
    </div>
  );
}
