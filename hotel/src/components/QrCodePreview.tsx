import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

export function QrCodePreview({
  value,
  size = 180,
  label,
  onDataUrlChange,
}: {
  value: string;
  size?: number;
  label?: string;
  onDataUrlChange?: (dataUrl: string) => void;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [failed, setFailed] = useState(false);
  const onDataUrlChangeRef = useRef(onDataUrlChange);
  onDataUrlChangeRef.current = onDataUrlChange;

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    if (!value) {
      setDataUrl('');
      onDataUrlChangeRef.current?.('');
      return;
    }

    QRCode.toDataURL(value, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: Math.max(256, size * 2),
      color: { dark: '#111827', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) {
          setDataUrl(url);
          onDataUrlChangeRef.current?.(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDataUrl('');
          setFailed(true);
          onDataUrlChangeRef.current?.('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (failed) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-lg border border-red-200 bg-red-50 p-3 text-center text-xs text-red-700"
      >
        Unable to generate QR code
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-lg border border-stone-200 bg-stone-50 text-xs text-stone-500"
      >
        Generating QR...
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      alt={label || 'QR Code'}
      width={size}
      height={size}
      className="rounded-lg border border-stone-200 bg-white p-1"
    />
  );
}
