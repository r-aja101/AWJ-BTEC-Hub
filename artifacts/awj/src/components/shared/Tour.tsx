import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { btn } from './kit';

export interface TourStep {
  /** CSS selectors tried in order; the first VISIBLE match is highlighted (none → centered bubble). */
  targets: string[];
  title: string;
  text: string;
}

const doneKey = (id: string) => `awj.tour.${id}.done`;

function visibleTarget(selectors: string[]): HTMLElement | null {
  for (const s of selectors) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(s))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
  }
  return null;
}

/**
 * First-visit tour: 3–4 short bubbles pointing at the main elements, "التالي" / "تخطَّ".
 * Shown once per role and browser (localStorage).
 */
export function Tour({ id, steps, ready = true }: { id: string; steps: TourStep[]; ready?: boolean }) {
  const [i, setI] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);

  // start once the page has its data (and only if never finished/skipped)
  useEffect(() => {
    if (!ready || localStorage.getItem(doneKey(id))) return;
    const t = window.setTimeout(() => setI(0), 700);
    return () => window.clearTimeout(t);
  }, [id, ready]);

  const finish = useCallback(() => {
    localStorage.setItem(doneKey(id), '1');
    setI(null);
  }, [id]);

  const step = i === null ? null : steps[i];

  // follow the target (scroll it into view, then track its position)
  useLayoutEffect(() => {
    if (!step) return;
    const el = visibleTarget(step.targets);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const update = () => setRect(visibleTarget(step.targets)?.getBoundingClientRect() ?? null);
    update();
    const t = window.setTimeout(update, 400);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step]);

  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && finish();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, finish]);

  if (!step || i === null) return null;
  const last = i === steps.length - 1;
  const pad = 6;
  const below = rect ? rect.bottom + 180 < window.innerHeight || rect.top < 200 : false;
  const bubbleStyle: React.CSSProperties = rect
    ? {
        top: below ? Math.min(rect.bottom + 12, window.innerHeight - 190) : undefined,
        bottom: below ? undefined : Math.max(window.innerHeight - rect.top + 12, 12),
        left: Math.min(Math.max(rect.left + rect.width / 2 - 160, 12), window.innerWidth - 332),
      }
    : { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };

  return (
    <div className="fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-label={step.title} data-testid="tour">
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-2xl ring-2 ring-primary transition-all duration-300"
          style={{
            top: rect.top - pad,
            left: rect.left - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)',
          }}
        />
      ) : (
        <div aria-hidden className="fixed inset-0 bg-black/55" />
      )}
      <div dir="rtl" className="fixed w-80 max-w-[calc(100vw-24px)] rounded-2xl border border-primary/40 bg-card p-4 shadow-xl animate-rise" style={bubbleStyle}>
        <div className="text-xs text-muted-foreground">
          <span className="num">{i + 1}</span> من <span className="num">{steps.length}</span>
        </div>
        <h2 className="mt-1 font-display text-lg font-bold">{step.title}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{step.text}</p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" onClick={finish} data-testid="button-tour-skip" className={btn({ variant: 'ghost', size: 'sm' })}>
            تخطَّ
          </button>
          <button type="button" autoFocus onClick={() => (last ? finish() : setI(i + 1))} data-testid="button-tour-next" className={btn({ size: 'sm' })}>
            {last ? 'ابدأ' : 'التالي'}
          </button>
        </div>
      </div>
    </div>
  );
}

const MENU = '[data-testid="button-open-drawer"]';

export const TEACHER_TOUR: TourStep[] = [
  { targets: ['[data-tour="radar"]'], title: 'رادار الصف', text: 'يرتّب طلابك بالألوان: الأحمر يحتاجونك الآن، الأصفر راجعهم، والأخضر تمام.' },
  { targets: ['[data-testid="button-new-work"]', '[data-testid="nav-new"]', MENU], title: '+ أنشئ واجباً', text: 'مهمة رسمية بمعايير P/M/D، أو نشاط سريع في الحصة.' },
  { targets: ['[data-tour="start-grading"]', '[data-testid="nav-grade"]', MENU], title: 'ابدأ التصحيح', text: 'نقرة لكل معيار، والتقدير والفيدباك يُكتبان وحدهما. تراجع ثم ترسل.' },
  { targets: ['[data-testid="nav-scan"]', MENU], title: 'امسح وسلّم', text: 'اعرض رمز الواجب على الشاشة أو اطبعه: الطالب يمسح ويصوّر ويسلّم من جواله.' },
];

export const STUDENT_TOUR: TourStep[] = [
  { targets: ['[data-tour="next-due"]', '[data-tour="assignments"]'], title: 'أقرب موعد', text: 'أول ما تراه: الواجب الذي يجب أن تسلّمه قبل غيره.' },
  { targets: ['[data-tour="open-submit"]', '[data-tour="assignments"]'], title: 'سلّم', text: 'افتح الواجب، ارفع ملفاتك أو صوّرها، ثم اضغط «سلّم الواجب».' },
  { targets: ['[data-testid="nav-scan"]', MENU], title: 'امسح وسلّم', text: 'امسح رمز الواجب الذي يعرضه أستاذك، صوّر عملك، وسلّمه بثوانٍ.' },
  { targets: ['[data-testid="nav-results"]', MENU], title: 'نتائجي', text: 'هنا تصلك نتيجة كل مهمة بعد أن يقيّمها أستاذك.' },
];

export const COORDINATOR_TOUR: TourStep[] = [
  { targets: ['#pending'], title: 'بانتظار الاعتماد', text: 'كل من يسجّل في مدرستك يظهر هنا. اعتمده كطالب أو كأستاذ.' },
  { targets: ['#users'], title: 'المستخدمون والأدوار', text: 'كل حسابات المدرسة: غيّر الدور أو عطّل حساباً عند الحاجة.' },
  { targets: ['#school-code'], title: 'كود المدرسة', text: 'شاركه مع أساتذتك وطلابك ليسجّلوا في مدرستك.' },
];
