import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { X } from 'lucide-react';
import { qrLink } from '@/lib/qr';

/** Fullscreen QR for the projector (activities and "امسح وسلّم"). Esc or ✕ closes it. */
export function QrScreen({ token, title, footer, onClose }: { token: string; title: string; footer?: ReactNode; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void QRCode.toDataURL(qrLink(token), { width: 1024, margin: 1, errorCorrectionLevel: 'M' }).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [token]);
  useEffect(() => {
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) void el.requestFullscreen().catch(() => undefined);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-[3vh] bg-white p-6 text-center text-black" data-testid="qr-screen" role="dialog" aria-label="رمز QR">
      <button type="button" onClick={onClose} aria-label="إغلاق" data-testid="button-close-qr" className="absolute end-4 top-4 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 hover:bg-neutral-200">
        <X className="h-6 w-6" />
      </button>
      <h1 dir="auto" className="font-display text-[min(6vw,5vh)] font-bold leading-tight">{title}</h1>
      {src ? <img src={src} alt="رمز QR للتسليم" className="aspect-square h-[62vh] max-w-[90vw] object-contain" /> : <div className="aspect-square h-[62vh] bg-neutral-100" />}
      {footer}
      <div className="text-[min(3vw,2.5vh)] text-neutral-600">امسح بكاميرا جوالك، صوّر، وسلّم</div>
    </div>
  );
}
