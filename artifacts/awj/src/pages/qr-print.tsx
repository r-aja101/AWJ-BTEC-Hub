import { useEffect, useState } from 'react';
import { Link, Redirect, useLocation, useParams, useSearch } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { ArrowRight, Printer } from 'lucide-react';
import { useAuth } from '@/contexts/auth';
import { supabase } from '@/lib/supabase';
import { homePathFor, isActive } from '@/lib/auth';
import { qrLink } from '@/lib/qr';
import { LOGO_URL } from '@/lib/brand';
import { cn } from '@/lib/utils';
import { btn } from '@/components/shared/kit';

interface PrintData {
  id: string;
  title: string;
  status: string;
  kind: 'official' | 'activity';
  qr_token: string;
  classes: { name: string } | null;
  tasks: { id: string; letter: string; title: string | null; qr_token: string }[];
}

interface Sheet {
  key: string;
  token: string;
  task: string | null;
}

/** A4 sheets to print for the workshop (/t/assignments/:id/qr?mode=task|assignment). */
export default function QrPrint() {
  const { id } = useParams<{ id: string }>();
  const mode = new URLSearchParams(useSearch()).get('mode') === 'task' ? 'task' : 'assignment';
  const [, navigate] = useLocation();
  const { profile } = useAuth();

  const q = useQuery({
    queryKey: ['assignment-qr', id],
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('assignments')
        .select('id,title,status,kind,qr_token,classes(name),tasks(id,letter,title,qr_token)')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      const a = data as unknown as PrintData | null;
      if (a) a.tasks.sort((x, y) => x.letter.localeCompare(y.letter));
      return a;
    },
  });

  if (profile && !(isActive(profile) && profile.role === 'teacher')) return <Redirect to={homePathFor(profile)} replace />;
  if (q.isSuccess && !q.data) return <Redirect to="/t" replace />;
  const a = q.data;

  const sheets: Sheet[] = !a
    ? []
    : mode === 'task' && a.kind !== 'activity'
      ? a.tasks.map((t) => ({ key: t.id, token: t.qr_token, task: `Task ${t.letter}${t.title ? ` · ${t.title}` : ''}` }))
      : [{ key: a.id, token: a.qr_token, task: null }];

  return (
    <main className="qr-print min-h-[100dvh] w-full">
      <div className="no-print mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-5 py-6">
        <Link href={a?.kind === 'activity' ? `/t/activities/${id}` : `/t/assignments/${id}`} data-testid="link-back" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight className="h-4 w-4" />
          {a?.kind === 'activity' ? 'صفحة النشاط' : 'صفحة الواجب'}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {a?.kind !== 'activity' && (
          <div className="inline-flex rounded-xl border border-border p-1" role="radiogroup" aria-label="نوع الرمز">
            {(['assignment', 'task'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => navigate(`/t/assignments/${id}/qr?mode=${m}`, { replace: true })}
                data-testid={`button-mode-${m}`}
                className={cn('h-9 rounded-lg px-3 text-sm font-medium transition-colors', mode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                {m === 'assignment' ? 'QR واحد للواجب' : 'QR لكل مهمة'}
              </button>
            ))}
          </div>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!a}
            data-testid="button-print"
            className={btn({ size: 'md' })}
          >
            <Printer className="h-4 w-4" />
            اطبع
          </button>
        </div>
      </div>
      {a?.status === 'draft' && <p className="no-print mx-auto max-w-3xl px-5 text-sm text-status-yellow">الواجب مسودة: الرمز لن يعمل قبل النشر.</p>}

      <div className="flex flex-col items-center gap-6 px-5 pb-16 print:gap-0 print:p-0">
        {!a ? (
          <div className="aspect-[210/297] w-full max-w-[560px] animate-pulse rounded-lg bg-card" />
        ) : (
          sheets.map((s) => <SheetView key={s.key} sheet={s} title={a.title} className={a.classes?.name ?? ''} />)
        )}
      </div>
    </main>
  );
}

function SheetView({ sheet, title, className }: { sheet: Sheet; title: string; className: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void QRCode.toDataURL(qrLink(sheet.token), { width: 1024, margin: 1, errorCorrectionLevel: 'M' }).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [sheet.token]);

  return (
    <section
      data-testid={`qr-sheet-${sheet.key}`}
      className="qr-sheet flex aspect-[210/297] w-full max-w-[560px] flex-col items-center justify-between rounded-lg bg-white p-8 text-center text-black shadow-lg print:max-w-none print:rounded-none print:shadow-none"
    >
      <div>
        <div className="text-base text-neutral-600 print:text-xl">{className}</div>
        <h1 dir="auto" className="mt-1 font-display text-2xl font-bold print:text-4xl">{title}</h1>
        {sheet.task && <div className="mt-3 inline-block rounded-xl border-2 border-black px-4 py-1 font-display text-xl font-bold print:text-3xl">{sheet.task}</div>}
      </div>
      {src ? <img src={src} alt="رمز QR للتسليم" className="aspect-square w-[78%]" /> : <div className="aspect-square w-[78%] bg-neutral-100" />}
      <div>
        <div className="font-display text-xl font-bold print:text-3xl">امسح بكاميرا جوالك وسلّم</div>
        <div className="mt-2 flex items-center justify-center gap-2 text-xs text-neutral-500 print:text-sm">
          <img src={LOGO_URL} alt="" aria-hidden className="h-7 w-7 rounded-lg print:h-9 print:w-9" />
          أوج AWJ
        </div>
      </div>
    </section>
  );
}
