import { useParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { formatShort } from '@/lib/submissions';
import { VERDICT_LABEL } from '@/lib/grading';
import { SAMPLE_STATUS, fetchSampleView, ivLoadError, reasonLabel, sampleViewKey } from '@/lib/iv';

/** Printable internal-verification form for one sampled submission. Always light (print page). */
export default function IvSamplePrint() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: sampleViewKey(id), queryFn: () => fetchSampleView(id) });
  const cell = 'border border-neutral-300 px-2 py-1.5 text-start align-top';

  if (q.isError) return <p className="p-8 text-center">{ivLoadError(q.error) ?? 'تعذّر التحميل'}</p>;
  if (!q.data) return <p className="p-8 text-center">…</p>;
  const v = q.data;

  return (
    <div dir="rtl" className="iv-print min-h-screen bg-white text-neutral-900 [color-scheme:light]">
      <div className="mx-auto max-w-[210mm] p-6 text-sm">
        <div className="no-print mb-4 flex justify-end">
          <button type="button" onClick={() => window.print()} data-testid="button-print" className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#9D00FF] px-4 font-semibold text-white">
            <Printer className="h-4 w-4" />اطبع
          </button>
        </div>
        <h1 className="text-xl font-bold">نموذج التحقق الداخلي من التقييم</h1>
        <p className="mt-1 text-neutral-600">{v.assignment.school}</p>

        <table className="mt-4 w-full border-collapse">
          <tbody>
            <tr><th className={cell}>الواجب</th><td className={cell} dir="auto">{v.assignment.title}</td><th className={cell}>الصف / الوحدة</th><td className={cell}>{v.assignment.class_name}{v.assignment.unit ? ` — ${v.assignment.unit}` : ''}</td></tr>
            <tr><th className={cell}>المقيِّم (الأستاذ)</th><td className={cell}>{v.assignment.teacher}</td><th className={cell}>{v.item.is_group ? 'المجموعة' : 'الطالب'}</th><td className={cell} dir="auto">{v.item.owner}</td></tr>
            <tr><th className={cell}>النسخة</th><td className={cell}>{v.item.version}{v.item.is_resubmission ? ' (إعادة تسليم)' : ''}</td><th className={cell}>سبب الاختيار</th><td className={cell}>{v.item.reasons.map(reasonLabel).join('، ')}</td></tr>
            <tr><th className={cell}>وقت التسليم</th><td className={cell}>{formatShort(v.submitted_at)}{v.is_late ? ' (متأخر)' : ''}</td><th className={cell}>إقرار الطالب</th><td className={cell}>{v.declared_at ? formatShort(v.declared_at) : 'لا يوجد'}{v.comprehensive_file_confirmed ? ' · أكد شمول الملف لجميع المهام' : ''}</td></tr>
          </tbody>
        </table>

        {v.students.map((s) => (
          <div key={s.student_id} className="mt-5 break-inside-avoid">
            <h2 className="font-bold">{v.students.length > 1 ? `${s.name} — ` : ''}التقدير: {s.feedback?.grade ?? '—'}</h2>
            <table className="mt-2 w-full border-collapse">
              <thead><tr className="bg-neutral-100"><th className={cell}>المعيار</th><th className={cell}>الوصف</th><th className={cell}>حكم الأستاذ</th><th className={cell}>رأي المقيّم الداخلي</th></tr></thead>
              <tbody>
                {s.marks.map((m) => (
                  <tr key={m.criterion_id}>
                    <td className={cell} dir="ltr">{m.code}</td>
                    <td className={cell} dir="auto">{m.description}{m.note ? ` — ${m.note}` : ''}</td>
                    <td className={cell}>{m.verdict ? VERDICT_LABEL[m.verdict] : '—'}</td>
                    <td className={`${cell} w-28`}>☐ أوافق ☐ لا</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {s.feedback && (
              <p className="mt-2 whitespace-pre-line rounded border border-neutral-300 p-2" dir="auto"><b>الفيدباك: </b>{s.feedback.body}</p>
            )}
            <p className="mt-1 text-neutral-600">تأكيد الأستاذ للأصالة: {s.feedback?.teacher_declared_at ? formatShort(s.feedback.teacher_declared_at) : 'لا يوجد'}</p>
          </div>
        ))}

        <table className="mt-6 w-full border-collapse break-inside-avoid">
          <tbody>
            <tr><th className={`${cell} w-40`}>القرار</th><td className={cell}>{v.item.status === 'open' ? '☐ أوافق على التقييم   ☐ لا أوافق' : SAMPLE_STATUS[v.item.status].label}</td></tr>
            <tr><th className={cell}>السبب</th><td className={`${cell} h-16`} dir="auto">{v.item.reason ?? ''}</td></tr>
            <tr><th className={cell}>الإجراء المطلوب</th><td className={`${cell} h-16`} dir="auto">{v.item.action ?? ''}</td></tr>
            <tr><th className={cell}>المقيّم الداخلي</th><td className={cell}>{v.item.decided_by ?? v.item.verifier ?? ''}</td></tr>
            <tr><th className={cell}>التاريخ</th><td className={cell}>{v.item.decided_at ? formatShort(v.item.decided_at) : ''}</td></tr>
            <tr><th className={cell}>التوقيع</th><td className={`${cell} h-12`} /></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
