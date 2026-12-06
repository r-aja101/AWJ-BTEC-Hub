import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { Camera } from 'lucide-react';
import { AppHeader, PageShell } from '@/components/shared';
import { PageTitle, Panel, btn } from '@/components/shared/kit';

/** Built into Chrome/Edge on Android and desktop; not in Safari (no extra library needed). */
interface DetectedCode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedCode[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

type State = 'idle' | 'starting' | 'scanning' | 'unsupported' | 'denied' | 'error' | 'foreign';

/** Only AWJ codes are followed, and only inside the app: /q/<token>. */
export function tokenFromCode(raw: string) {
  return raw.match(/\/q\/([A-Za-z0-9_-]{4,80})(?:[/?#]|$)/)?.[1] ?? null;
}

/** Student "امسح وسلّم": opens the camera and goes straight to the scanned assignment. */
export default function StudentScan() {
  const [, navigate] = useLocation();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [state, setState] = useState<State>('idle');
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;

  function stop() {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }
  useEffect(() => stop, []);

  async function start() {
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setState('unsupported');
      return;
    }
    setState('starting');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch (e) {
      setState((e as Error).name === 'NotAllowedError' ? 'denied' : 'error');
      return;
    }
    const el = video.current!;
    el.srcObject = stream.current;
    await el.play().catch(() => undefined);
    setState('scanning');
    const detector = new Detector({ formats: ['qr_code'] });
    const tick = async () => {
      if (!stream.current) return;
      try {
        const codes = await detector.detect(el);
        const token = codes.map((c) => tokenFromCode(c.rawValue)).find(Boolean);
        if (token) {
          stop();
          navigate(`/q/${token}`);
          return;
        }
        if (codes.length) setState('foreign');
      } catch {
        // a frame that could not be read: try the next one
      }
      window.setTimeout(() => void tick(), 250);
    };
    void tick();
  }

  const live = state === 'starting' || state === 'scanning' || state === 'foreign';

  return (
    <PageShell width="narrow">
      <AppHeader />
      <PageTitle className="mt-8 animate-rise" title="امسح وسلّم" subtitle="وجّه الكاميرا لرمز QR الواجب، ثم صوّر عملك وسلّمه." />

      <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        <div className={live ? 'relative overflow-hidden rounded-2xl border border-primary/40 bg-black' : 'hidden'}>
          <video ref={video} playsInline muted className="aspect-square w-full object-cover" data-testid="scan-video" />
          <div aria-hidden className="pointer-events-none absolute inset-[18%] rounded-3xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          <p className="absolute inset-x-0 bottom-0 bg-black/60 px-3 py-2 text-center text-sm text-white" role="status">
            {state === 'foreign' ? 'هذا ليس رمز واجب من أوج. وجّه الكاميرا لرمز أستاذك.' : state === 'starting' ? 'جارٍ تشغيل الكاميرا…' : 'وجّه الكاميرا للرمز…'}
          </p>
        </div>

        {!live && (
          <Panel className="flex flex-col items-center gap-4 py-8 text-center">
            <div className="text-5xl" aria-hidden>📷</div>
            {state === 'idle' && (
              <button type="button" onClick={() => void start()} data-testid="button-start-scan" className={btn({ size: 'xl' })}>
                <Camera />
                افتح الكاميرا
              </button>
            )}
            {state === 'denied' && (
              <>
                <p className="font-medium">لم تسمح باستخدام الكاميرا.</p>
                <p className="text-sm text-muted-foreground">اسمح للمتصفح بالكاميرا من إعدادات الموقع، ثم حاول مرة أخرى.</p>
                <button type="button" onClick={() => void start()} className={btn({ variant: 'outline' })}>إعادة المحاولة</button>
              </>
            )}
            {state === 'error' && (
              <>
                <p className="font-medium">تعذّر تشغيل الكاميرا.</p>
                <button type="button" onClick={() => void start()} className={btn({ variant: 'outline' })}>إعادة المحاولة</button>
              </>
            )}
            {(state === 'unsupported' || state === 'idle') && (
              <p className="max-w-sm text-sm text-muted-foreground" data-testid="text-scan-fallback">
                {state === 'unsupported' && <span className="mb-1 block font-medium text-foreground">متصفحك لا يدعم المسح من داخل الصفحة.</span>}
                يمكنك أيضاً فتح كاميرا الجوال العادية وتوجيهها للرمز: يفتح الرابط هنا مباشرة.
              </p>
            )}
          </Panel>
        )}
      </div>
    </PageShell>
  );
}
