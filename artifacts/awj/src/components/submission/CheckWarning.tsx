import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { reportWarnings, type CheckReport } from '@/lib/precheck';

/** Small ⚠️ next to a submission whose pre-submit check had warnings; hover/tap lists them. */
export function CheckWarning({ report, testId }: { report: CheckReport | null | undefined; testId?: string }) {
  const lines = reportWarnings(report);
  if (!lines.length) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={`ملاحظات الفحص: ${lines.join('، ')}`}
          data-testid={testId ?? 'icon-check-warning'}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-sm hover:bg-status-yellow-soft"
        >
          ⚠️
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" dir="rtl" className="max-w-72 text-start">
        <p className="mb-1 font-semibold">سلّم مع ملاحظات الفحص:</p>
        <ul className="flex flex-col gap-0.5">
          {lines.map((l, i) => (
            <li key={i} dir="auto">⚠️ {l}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
