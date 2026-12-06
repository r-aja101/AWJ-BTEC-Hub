import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Plus, Send } from 'lucide-react';
import { Link } from 'wouter';
import { AppHeader, PageShell } from '@/components/shared';
import { EmptyState, ErrorState, LoadingBlock, PageTitle, Panel, btn } from '@/components/shared/kit';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/hooks/use-toast';
import { fetchTeacherClasses, teacherClassesKey } from '@/lib/nav-data';
import { createClassAnnouncement, fetchTeacherAnnouncements, postAnnouncementAllClasses } from '@/lib/work-management';
import { AnnouncementLifecycleMore } from '@/components/work/AnnouncementLifecycleMore';

const ALL_SCHOOL_CLASSES = '__all_school_classes__';

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function TeacherAnnouncements() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const isCoordinator = profile?.role === 'coordinator';
  const isTeacher = profile?.role === 'teacher';
  const [classId, setClassId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const classes = useQuery({ queryKey: teacherClassesKey(profile?.id), enabled: isTeacher && !!profile?.id, queryFn: () => fetchTeacherClasses(profile!.id) });
  const announcements = useQuery({ queryKey: ['teacher-announcements'], queryFn: () => fetchTeacherAnnouncements() });
  const create = useMutation<number | string, Error, { classId: string; title: string; body: string }>({
    mutationFn: (values: { classId: string; title: string; body: string }) =>
      values.classId === ALL_SCHOOL_CLASSES
        ? postAnnouncementAllClasses(values.title, values.body)
        : createClassAnnouncement(values.classId, values.title, values.body),
    onSuccess: async (_result, values) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['teacher-announcements'] }),
        qc.invalidateQueries({ queryKey: ['work-audit'] }),
        qc.invalidateQueries({ queryKey: ['student-announcements'] }),
      ]);
      setTitle('');
      setBody('');
      toast({ title: values.classId === ALL_SCHOOL_CLASSES ? 'نُشر الإعلان لكل صفوف المدرسة ووصل التنبيه لطلابها' : 'تم نشر الإعلان للصف' });
    },
    onError: (error) => toast({
      title: error instanceof Error && error.message.includes('AWJ_NO_CLASSES')
        ? 'لا توجد صفوف في المدرسة لنشر الإعلان فيها'
        : 'تعذّر نشر الإعلان، حاول مرة أخرى',
      variant: 'destructive',
    }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const allowedClass = classId === ALL_SCHOOL_CLASSES
      ? isCoordinator
      : classes.data?.some((item) => item.id === classId);
    if (!allowedClass || !title.trim() || !body.trim()) return;
    create.mutate({ classId, title: title.trim(), body: body.trim() });
  }

  return (
    <PageShell>
      <AppHeader />
      <PageTitle className="mt-9" title="إعلانات الصفوف" subtitle="رسالة واحدة واضحة تصل لطلاب الصف المختار." />
      <Panel className="mt-7">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold"><Plus className="h-5 w-5 text-primary" /> إعلان جديد</h2>
        {isTeacher && classes.isLoading ? <LoadingBlock className="mt-4" height="h-12" /> : isTeacher && classes.isError ? <ErrorState className="mt-4" message="تعذّر تحميل الصفوف." onRetry={() => void classes.refetch()} /> : (isCoordinator || classes.data?.length) ? (
          <form onSubmit={submit} className="mt-4 flex flex-col gap-4" data-testid="form-class-announcement">
            <label className="flex flex-col gap-2 text-sm font-medium">
              الصف
              <select value={classId} onChange={(e) => setClassId(e.target.value)} required data-testid="select-announcement-class" className="h-12 rounded-xl border border-input bg-background px-3 outline-none focus:border-primary">
                <option value="">اختر الصف</option>
                {isCoordinator && <option value={ALL_SCHOOL_CLASSES}>كل صفوف المدرسة</option>}
                {classes.data?.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-2 text-sm font-medium">
              عنوان الإعلان
              <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} dir="auto" data-testid="input-announcement-title" className="h-12 rounded-xl border border-input bg-background px-3 outline-none focus:border-primary" placeholder="مثال: موعد تسليم المشروع" />
            </label>
            <label className="flex flex-col gap-2 text-sm font-medium">
              نص الإعلان
              <textarea value={body} onChange={(e) => setBody(e.target.value)} required maxLength={4000} rows={4} dir="auto" data-testid="input-announcement-body" className="resize-y rounded-xl border border-input bg-background px-3 py-2 outline-none focus:border-primary" placeholder="اكتب التفاصيل التي يحتاجها طلاب الصف." />
            </label>
            <button type="submit" disabled={create.isPending || !classId || !title.trim() || !body.trim()} data-testid="button-publish-announcement" className={btn({ size: 'md' })}>
              <Send /> {create.isPending ? 'جارٍ النشر' : 'انشر الإعلان'}
            </button>
          </form>
        ) : <EmptyState className="mt-4" title="لا توجد صفوف جاهزة للإعلان" hint="أنشئ صفاً أولاً، ثم يمكنك إرسال إعلان لطلابه." data-testid="empty-announcement-classes" />}
      </Panel>

      <section className="mt-10">
        <h2 className="mb-3 flex items-center gap-2 font-display text-xl font-semibold"><Megaphone className="h-5 w-5 text-primary" /> إعلاناتك</h2>
        {announcements.isLoading ? <LoadingBlock rows={3} height="h-24" /> : announcements.isError ? <ErrorState onRetry={() => void announcements.refetch()} /> : announcements.data?.length ? (
          <div className="grid gap-3 md:grid-cols-2" data-testid="list-teacher-announcements">
            {announcements.data.map((item) => (
              <Panel key={item.id} as="article" data-testid={`card-announcement-${item.id}`} className="flex flex-col justify-between gap-3 transition-colors hover:border-primary/50">
                <Link href={`/t/announcements/${item.id}`} data-testid={`link-announcement-${item.id}`} className="block min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <h3 dir="auto" className="font-display text-lg font-semibold">{item.title}</h3>
                    <span className="shrink-0 text-xs text-muted-foreground">{dateLabel(item.created_at)}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{item.class_name}</p>
                  <p dir="auto" className="mt-3 line-clamp-2 whitespace-pre-line text-sm text-foreground/80">{item.body}</p>
                </Link>
                <div className="self-start">
                  <AnnouncementLifecycleMore id={item.id} title={item.title} testId={`button-more-announcement-${item.id}`} />
                </div>
              </Panel>
            ))}
          </div>
        ) : <EmptyState title="لم تنشر إعلاناً بعد" hint="أنشئ إعلاناً من النموذج أعلاه ليظهر هنا ولدى طلاب الصف." data-testid="empty-teacher-announcements" />}
      </section>
    </PageShell>
  );
}
