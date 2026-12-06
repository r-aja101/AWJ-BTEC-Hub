import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Columns2 } from 'lucide-react';
import { fetchSimilarity, KIND_LABEL } from '@/lib/similarity';
import { cn } from '@/lib/utils';

/** Assignment page: open similarity pairs + the record of confirmed copies (teacher only). */
export function SimilarityCard({ assignmentId }: { assignmentId: string }) {
  const q = useQuery({ queryKey: ['similarity', assignmentId], queryFn: () => fetchSimilarity(assignmentId) });
  const pairs = q.data?.pairs ?? [];
  if (!q.data || pairs.length === 0) return null;
  const open = pairs.filter((p) => p.status === 'open');
  const confirmed = pairs.filter((p) => p.status === 'confirmed');

  return (
    <section
      data-testid="card-similarity"
      className={cn('rounded-2xl border p-5', open.length ? 'border-status-red-border bg-status-red-soft' : 'border-card-border bg-card')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">
          {open.length ? `🔴 تشابه يحتاج مراجعة: ${open.length}` : 'فحص التشابه'}
        </h2>
        <Link
          href={`/t/assignments/${assignmentId}/similarity`}
          data-testid="link-similarity"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-sm font-medium hover:border-primary/60"
        >
          <Columns2 className="h-4 w-4" />
          افتح المقارنة
        </Link>
      </div>
      {confirmed.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium text-muted-foreground">نسخ مؤكد</p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {confirmed.map((p) => (
              <li key={p.id} data-testid={`confirmed-${p.id}`} className="flex flex-wrap items-center gap-2 text-sm">
                <span dir="auto" className="font-medium">{p.a.name}</span>
                <span className="text-muted-foreground">↔</span>
                <span dir="auto" className="font-medium">{p.b.name}</span>
                <span className="text-muted-foreground">· {KIND_LABEL[p.kind]} {p.score}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {open.length === 0 && confirmed.length === 0 && (
        <p className="mt-2 text-sm text-muted-foreground">كل حالات التشابه رُوجعت.</p>
      )}
    </section>
  );
}
