import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Film, Image as ImageIcon, Presentation } from 'lucide-react';
import { KIND_LABELS, formatSize, signedUrls, type FileKind, type SubmissionFile } from '@/lib/submissions';

const ICONS: Record<FileKind, typeof FileText> = {
  image: ImageIcon,
  pdf: FileText,
  word: FileText,
  powerpoint: Presentation,
  video: Film,
};

/**
 * Files of one submission (signed, short-lived links only).
 * inline: images and PDFs are shown directly (teacher review); otherwise compact rows.
 */
export function SubmittedFiles({ files, inline = false }: { files: SubmissionFile[]; inline?: boolean }) {
  const paths = files.map((f) => f.path);
  const urls = useQuery({
    queryKey: ['signed-urls', ...paths],
    enabled: paths.length > 0,
    staleTime: 30 * 60 * 1000,
    queryFn: () => signedUrls(paths),
  });
  const downloads = useQuery({
    queryKey: ['signed-urls-download', ...paths],
    enabled: paths.length > 0,
    staleTime: 30 * 60 * 1000,
    queryFn: () => signedUrls(paths, true),
  });

  if (files.length === 0) return <p className="text-sm text-muted-foreground">لا ملفات</p>;

  return (
    <ul className="flex flex-col gap-2">
      {files.map((f) => {
        const Icon = ICONS[f.kind];
        const view = urls.data?.[f.path];
        const dl = downloads.data?.[f.path];
        const displayName = f.covers_all_tasks ? `ملف شامل لكل المهام · ${f.file_name}` : f.file_name;
        return (
          <li key={f.id} data-testid={`file-${f.id}`} className="overflow-hidden rounded-xl border border-border bg-background">
            <div className="flex items-center gap-3 px-3 py-2">
              <Icon className="h-4 w-4 shrink-0 text-primary" />
              {view ? (
                  <a href={view} target="_blank" rel="noreferrer" dir="auto" title={displayName} className="min-w-0 flex-1 truncate text-sm hover:underline">
                  {displayName}
                </a>
              ) : (
                <span dir="auto" title={displayName} className="min-w-0 flex-1 truncate text-sm">{displayName}</span>
              )}
              <span className="shrink-0 text-xs text-muted-foreground">
                {KIND_LABELS[f.kind]} · <span dir="ltr">{formatSize(f.size_bytes)}</span>
              </span>
              {dl && (
                <a href={dl} aria-label={`تحميل ${f.file_name}`} data-testid={`link-download-${f.id}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground">
                  <Download className="h-4 w-4" />
                </a>
              )}
            </div>
            {inline && view && f.kind === 'image' && (
              <img src={view} alt={f.file_name} loading="lazy" className="max-h-[70vh] w-full bg-black/40 object-contain" />
            )}
            {inline && view && f.kind === 'pdf' && (
              <iframe src={view} title={f.file_name} className="h-[70vh] w-full border-t border-border bg-white" />
            )}
            {inline && view && f.kind === 'video' && (
              <video src={view} controls preload="metadata" className="max-h-[70vh] w-full bg-black" />
            )}
          </li>
        );
      })}
    </ul>
  );
}
