import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/auth';
import { fetchTeacherReturns, teacherReturnsKey } from '@/lib/iv';

/**
 * Grading screen: sampled submissions of this assignment the internal verifier did not agree with
 * (reason + required action). Re-sending the feedback sends the item back to the verifier.
 * Silent when migration 019 is not applied or nothing came back.
 */
export function IvReturnsBanner({ assignmentId, onOpen }: { assignmentId: string; onOpen: (submissionId: string) => void }) {
  const { profile } = useAuth();
  const q = useQuery({ queryKey: teacherReturnsKey(profile?.id), enabled: !!profile?.id, queryFn: fetchTeacherReturns, retry: false, refetchInterval: 60_000 });
  const items = (q.data?.samples ?? []).filter((x) => x.assignment_id === assignmentId);
  if (!items.length) return null;
  return (
    <div className="mt-6 rounded-2xl border border-status-red-border bg-status-red-soft p-4 text-sm" data-testid="banner-iv-returns">
      <div className="font-semibold">المقيّم الداخلي لم يوافق على {items.length === 1 ? 'تقييم واحد' : `${items.length} تقييمات`}</div>
      <ul className="mt-2 flex flex-col gap-2">
        {items.map((x) => (
          <li key={x.submission_id}>
            <button type="button" onClick={() => onOpen(x.submission_id)} className="text-start hover:underline" data-testid={`button-iv-return-${x.submission_id}`}>
              <b dir="auto">{x.owner}</b>{x.decided_by ? ` · ${x.decided_by}` : ''}
              {x.reason && <span dir="auto" className="block">السبب: {x.reason}</span>}
              {x.action && <span dir="auto" className="block">المطلوب: {x.action}</span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">عدّل الأحكام ثم أرسل النتيجة من جديد لتعود للمقيّم.</p>
    </div>
  );
}
