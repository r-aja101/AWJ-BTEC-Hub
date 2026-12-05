import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { AppLogo, PageShell } from '@/components/shared';
import { RadarView } from '@/components/radar/ClassRadar';
import { authErrorMessage } from '@/lib/auth';
import { fetchDemoShowcase, signInDemo } from '@/lib/demo';
import { cn } from '@/lib/utils';

const SURVEY = [
  { big: '4 من 4', label: 'أساتذة: ربع الفيدباك مكرر' },
  { big: '3 من 4', label: 'يستلمون واجبات ناقصها معيار' },
  { big: '5-10+', label: 'دقائق فيدباك لكل طالب' },
];

const STEPS = [
  { icon: '📱', text: 'الطالب يمسح ويسلّم' },
  { icon: '🎯', text: 'الأستاذ يعرف من يحتاجه' },
  { icon: '⚡', text: 'يصحّح والفيدباك يُكتب وحده' },
];

const FEATURES = [
  { icon: '📥', text: 'كل تسليم نسخة جديدة، والقديمة محفوظة.' },
  { icon: '🎯', text: 'رادار يرتّب الصف: يحتاجونك، راجعهم، تمام.' },
  { icon: '⏰', text: 'الموعد يُقفل وحده، والتمديد لطالب أو مجموعة.' },
  { icon: '✅', text: 'تصحيح بنقرة على معايير P/M/D.' },
  { icon: '✍️', text: 'فيدباك يُكتب من المعايير، تعدّله ولا تكتبه.' },
  { icon: '🔍', text: 'كشف الملفات المتطابقة بين الطلاب.' },
];

/** Public landing (guests only; signed-in users are redirected home by GuestOnly). */
export default function Landing() {
  return (
    <PageShell width="wide" className="py-8 sm:py-10 lg:py-12">
      <header className="animate-rise flex items-center justify-between">
        <AppLogo />
        <Link href="/login" data-testid="link-login-header" className="text-sm text-muted-foreground transition-colors hover:text-foreground">
          دخول
        </Link>
      </header>

      <Hero />
      <RadarPreview />

      <Section title="من استبيان أساتذة BTEC">
        <div className="grid gap-3 sm:grid-cols-3">
          {SURVEY.map((s, i) => (
            <div key={i} data-testid={`survey-${i}`} className="rounded-2xl border border-card-border bg-card p-6">
              <div dir="ltr" className="text-end font-display text-4xl font-bold text-primary sm:text-5xl">{s.big}</div>
              <div className="mt-2 text-muted-foreground">{s.label}</div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="كيف يعمل">
        <ol className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          {STEPS.map((s, i) => (
            <li key={i} className="contents">
              {i > 0 && <span aria-hidden className="self-center text-2xl text-primary sm:rotate-0 rotate-[-90deg]">←</span>}
              <div data-testid={`step-${i}`} className="flex flex-1 items-center gap-3 rounded-2xl border border-card-border bg-card p-5">
                <span className="text-3xl">{s.icon}</span>
                <span className="font-display text-lg font-semibold">{s.text}</span>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="كل ما يحتاجه الصف">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <li key={i} data-testid={`feature-${i}`} className="flex items-center gap-3 rounded-2xl border border-card-border bg-card p-5">
              <span className="text-2xl">{f.icon}</span>
              <span>{f.text}</span>
            </li>
          ))}
        </ul>
        <p data-testid="text-btec" className="mt-6 text-center text-muted-foreground">
          مبني على طريقة <span dir="ltr">BTEC</span>: معايير <span dir="ltr">P/M/D</span>، مهام <span dir="ltr">A-D</span>، مجموعات، ومقيّم خارجي.
        </p>
      </Section>

      <section className="mt-20 mb-6 rounded-3xl border border-primary/40 bg-primary/10 px-6 py-14 text-center animate-rise">
        <h2 data-testid="text-closing" className="font-display text-3xl font-bold sm:text-4xl">نحن لا نتبع القمة، نحن نصنعها</h2>
        <Link
          href="/signup"
          data-testid="link-start"
          className="mt-8 inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-8 font-medium text-primary-foreground shadow-[0_0_32px_-6px_hsl(var(--primary)/0.7)] transition-opacity hover:opacity-90"
        >
          ابدأ الآن
          <ArrowLeft className="h-4 w-4" />
        </Link>
      </section>
    </PageShell>
  );
}

function Hero() {
  const [busy, setBusy] = useState<'teacher' | 'student' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function tryAs(role: 'teacher' | 'student') {
    setBusy(role);
    setError(null);
    try {
      await signInDemo(role);
      // GuestOnly redirects to the account's home once the profile loads.
    } catch (e) {
      setError(authErrorMessage(e as Error));
      setBusy(null);
    }
  }

  return (
    <section className="py-14 text-center sm:py-20 animate-rise" style={{ animationDelay: '80ms' }}>
      <h1 data-testid="text-headline" className="font-display text-4xl font-bold leading-[1.25] tracking-tight sm:text-6xl">
        كل واجبات <span dir="ltr" className="text-primary">BTEC</span> بمكان واحد
      </h1>
      <p data-testid="text-subline" className="mx-auto mt-6 max-w-2xl text-base text-muted-foreground sm:text-lg">
        بدل واتساب والإيميل والفلاشة: الطالب يسلّم، والأستاذ يعرف من يحتاجه أولاً، ويصحّح بدقائق.
      </p>
      <div className="mx-auto mt-10 flex max-w-xl flex-col gap-3 sm:flex-row">
        <DemoButton primary loading={busy === 'teacher'} disabled={!!busy} onClick={() => tryAs('teacher')} testId="button-demo-teacher">
          🎯 جرّب كأستاذ
        </DemoButton>
        <DemoButton loading={busy === 'student'} disabled={!!busy} onClick={() => tryAs('student')} testId="button-demo-student">
          🎯 جرّب كطالب
        </DemoButton>
      </div>
      {error && <p role="alert" data-testid="text-demo-error" className="mt-3 text-sm text-status-red">{error}</p>}
      <div className="mt-5 flex items-center justify-center gap-4 text-sm">
        <Link href="/signup" data-testid="link-signup" className="text-muted-foreground transition-colors hover:text-foreground">إنشاء حساب</Link>
        <span className="text-border">|</span>
        <Link href="/login" data-testid="link-login" className="text-muted-foreground transition-colors hover:text-foreground">دخول</Link>
      </div>
    </section>
  );
}

function DemoButton({ primary, loading, disabled, onClick, testId, children }: {
  primary?: boolean; loading: boolean; disabled: boolean; onClick: () => void; testId: string; children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={cn(
        'inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl px-6 font-display text-lg font-semibold transition-opacity disabled:opacity-60',
        primary
          ? 'bg-primary text-primary-foreground shadow-[0_0_40px_-6px_hsl(var(--primary)/0.8)] hover:opacity-90'
          : 'border-2 border-primary/70 text-foreground hover:bg-primary/10',
      )}
    >
      {loading && <Loader2 className="h-5 w-5 animate-spin" />}
      {children}
    </button>
  );
}

/** The real radar of the demo class (snapshot from the last daily reset), read-only. */
function RadarPreview() {
  const show = useQuery({ queryKey: ['demo-showcase'], queryFn: fetchDemoShowcase, staleTime: 5 * 60_000 });
  if (show.isError || show.data === null) return null;
  return (
    <section data-testid="section-radar-preview" className="animate-rise" style={{ animationDelay: '160ms' }}>
      <div className="overflow-hidden rounded-3xl border border-card-border bg-background shadow-[0_0_80px_-30px_hsl(var(--primary)/0.6)]">
        <div className="flex items-center justify-between gap-3 border-b border-border bg-card/60 px-4 py-2.5 text-xs text-muted-foreground sm:px-6">
          <span className="flex gap-1.5" aria-hidden>
            <span className="h-2.5 w-2.5 rounded-full bg-status-red" />
            <span className="h-2.5 w-2.5 rounded-full bg-status-yellow" />
            <span className="h-2.5 w-2.5 rounded-full bg-status-green" />
          </span>
          <span className="truncate">رادار الصف · {show.data?.class_name ?? '…'} · بيانات تجريبية</span>
        </div>
        <div className="relative max-h-[560px] overflow-hidden px-4 pb-6 sm:px-6">
          {show.data ? (
            <RadarView radar={show.data.radar} recent={show.data.recent} now={Date.now()} />
          ) : (
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              {[0, 1, 2].map((i) => <div key={i} className="h-36 animate-pulse rounded-2xl bg-card" />)}
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-background to-transparent" />
        </div>
      </div>
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-20 animate-rise">
      <h2 className="mb-6 text-center font-display text-2xl font-bold sm:text-3xl">{title}</h2>
      {children}
    </section>
  );
}
