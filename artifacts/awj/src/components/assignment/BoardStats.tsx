import { StatCard, GradeDistribution, onTimeTone } from '@/components/shared/charts';
import type { Board } from '@/lib/board';

/** Numbers at the top of the teacher assignment page (same style as the coordinator dashboard). */
export function BoardStats({ board }: { board: Board }) {
  const s = board.stats;
  return (
    <section data-testid="section-board-stats" className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard testId="stat-submitted" value={<>{s.submitted}<span className="text-lg text-muted-foreground">/{s.total}</span></>} label="سلّم" tone="primary" />
        <StatCard testId="stat-late" value={s.late} label="متأخرون" tone={s.late ? 'yellow' : undefined}
          hint={s.missing_overdue ? `${s.missing_overdue} لم يسلّموا بعد الموعد` : undefined} />
        <StatCard testId="stat-waiting" value={s.waiting} label="بانتظار التصحيح" tone={s.waiting ? 'red' : undefined} />
        <StatCard testId="stat-graded" value={s.graded} label="صحّحت" tone={s.graded ? 'green' : undefined} />
        <StatCard testId="stat-on-time" value={s.on_time_pct === null ? '—' : `${s.on_time_pct}%`} label="الالتزام بالموعد" tone={onTimeTone(s.on_time_pct)} />
        <div className="col-span-2 rounded-2xl border border-card-border bg-card p-4 sm:col-span-1">
          <div className="mb-2 text-sm font-medium text-foreground/90">توزيع الدرجات</div>
          <GradeDistribution grades={s.grades} testId="board-grades" />
        </div>
      </div>
    </section>
  );
}
