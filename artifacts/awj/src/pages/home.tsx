import { AppLogo, BigStat, PageShell, ProgressBar, StatusBadge } from '@/components/shared';
import { ConnectionIndicator } from '@/components/shared/ConnectionIndicator';

const levels = [
  { key: 'P', label: 'Pass', cls: 'bg-level-p-soft text-level-p' },
  { key: 'M', label: 'Merit', cls: 'bg-level-m-soft text-level-m' },
  { key: 'D', label: 'Distinction', cls: 'bg-level-d-soft text-level-d' },
];

export default function Home() {
  return (
    <PageShell>
      <header className="animate-rise flex items-center justify-between">
        <AppLogo />
        <span className="text-xs text-muted-foreground">الأساس البصري</span>
      </header>

      <section className="mt-20 sm:mt-28 animate-rise" style={{ animationDelay: '80ms' }}>
        <h1 data-testid="text-headline" className="font-display text-4xl font-bold leading-[1.25] tracking-tight sm:text-6xl">
          كل واجبات <span dir="ltr" className="text-primary">BTEC</span>
          <br />
          بمكان واحد
        </h1>
        <p className="mt-6 max-w-md text-base text-muted-foreground sm:text-lg">
          تسليم، متابعة، تصحيح، وتغذية راجعة. نظرة واحدة تكفي.
        </p>
      </section>

      <section className="mt-20 animate-rise" style={{ animationDelay: '160ms' }}>
        <div className="mb-6 flex items-center justify-between gap-4">
          <h2 className="font-display text-lg font-semibold">ألوان الحالة</h2>
          <span data-testid="text-preview-note" className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            معاينة شكلية — أرقام تجريبية
          </span>
        </div>
        <div className="flex flex-wrap gap-3">
          <StatusBadge tone="red" pulse />
          <StatusBadge tone="yellow" />
          <StatusBadge tone="green" />
        </div>
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <BigStat tone="red" value={4} label="يحتاج تدخل" hint="تسليمات متأخرة" testId="stat-red" />
          <BigStat tone="yellow" value={17} label="يحتاج مراجعة" hint="بانتظار التصحيح" testId="stat-yellow" />
          <BigStat tone="green" value={83} label="تمام" hint="مُقيّمة ومُرسلة" testId="stat-green" />
        </div>
        <div className="mt-8 grid gap-6 rounded-2xl border border-card-border bg-card p-6 sm:p-7">
          <ProgressBar value={83} max={104} label="تقدّم التصحيح" testId="progress-grading" />
          <ProgressBar value={9} max={26} tone="yellow" label="Task B" testId="progress-task-b" />
        </div>
      </section>

      <section className="mt-16 animate-rise" style={{ animationDelay: '220ms' }}>
        <h2 className="mb-6 font-display text-lg font-semibold">مستويات المعايير</h2>
        <div className="flex flex-wrap gap-3" dir="ltr">
          {levels.map((l) => (
            <span key={l.key} data-testid={`badge-level-${l.key}`} className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium ${l.cls}`}>
              <span className="num font-bold">{l.key}</span>
              <span className="opacity-80">{l.label}</span>
            </span>
          ))}
        </div>
      </section>

      <section className="mt-16 animate-rise" style={{ animationDelay: '280ms' }}>
        <h2 className="mb-6 font-display text-lg font-semibold">قاعدة البيانات</h2>
        <ConnectionIndicator />
      </section>
    </PageShell>
  );
}
