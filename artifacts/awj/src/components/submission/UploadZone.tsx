import { useRef, useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, FileText, Paperclip, X } from 'lucide-react';
import { ACCEPT, formatSize, similarityWordCount } from '@/lib/submissions';
import { cn } from '@/lib/utils';
import type { UploadItem } from './useUploads';
import { btn } from '@/components/shared/kit';

/** One big drop area per task: "صوّر" (camera on phones) + "اختر ملف", then the file list. */
export function UploadZone({
  taskLetter,
  items,
  onAdd,
  onRemove,
  singleFile = false,
}: {
  taskLetter: string;
  items: UploadItem[];
  onAdd: (files: FileList | File[]) => void;
  onRemove: (key: string) => void;
  singleFile?: boolean;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div className="mt-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) onAdd(singleFile ? [e.dataTransfer.files[0]] : e.dataTransfer.files);
        }}
        data-testid={`zone-upload-${taskLetter}`}
        className={cn(
          'flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed p-5 text-center transition-colors',
          over ? 'border-primary bg-primary/10' : 'border-border bg-background/50',
        )}
      >
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <button
            type="button"
            onClick={() => camera.current?.click()}
            data-testid={`button-camera-${taskLetter}`}
            className={btn({ size: 'lg' })}
          >
            <Camera className="h-5 w-5" />
            صوّر
          </button>
          <button
            type="button"
            onClick={() => picker.current?.click()}
            data-testid={`button-pick-${taskLetter}`}
            className={btn({ variant: 'outline', size: 'lg' })}
          >
            <Paperclip className="h-5 w-5" />
            اختر ملف
          </button>
        </div>
        <p className="text-xs text-muted-foreground">صور، PDF، Word، PowerPoint، فيديو · الحد 10MB (الفيديو 50MB)</p>
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          data-testid={`input-camera-${taskLetter}`}
          onChange={(e) => {
            if (e.target.files?.length) onAdd(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={picker}
          type="file"
          accept={ACCEPT}
          multiple={!singleFile}
          className="hidden"
          data-testid={`input-file-${taskLetter}`}
          onChange={(e) => {
            if (e.target.files?.length) onAdd(singleFile ? [e.target.files[0]] : e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {items.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {items.map((it) => (
            <li
              key={it.key}
              data-testid={`upload-item-${it.key}`}
              className={cn('rounded-xl border bg-background px-3 py-2', it.status === 'error' ? 'border-status-red-border' : 'border-border')}
            >
              <div className="flex items-center gap-3">
                {it.status === 'done' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-status-green" />
                ) : it.status === 'error' ? (
                  <AlertCircle className="h-4 w-4 shrink-0 text-status-red" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 animate-pulse text-primary" />
                )}
                <span dir="auto" className="min-w-0 flex-1 truncate text-sm">{it.name}</span>
                <span dir="ltr" className="shrink-0 text-xs text-muted-foreground">
                  {it.status === 'working' && it.stage === 'upload' ? `${Math.round(it.progress * 100)}%` : formatSize(it.size)}
                </span>
                <button
                  type="button"
                  onClick={() => onRemove(it.key)}
                  aria-label={`حذف ${it.name}`}
                  data-testid={`button-remove-upload-${it.key}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-status-red-soft hover:text-status-red"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {it.status === 'working' && (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn('h-full rounded-full bg-primary transition-all', it.stage === 'prepare' && 'w-1/12 animate-pulse')}
                    style={it.stage === 'upload' ? { width: `${Math.max(4, it.progress * 100)}%` } : undefined}
                  />
                </div>
              )}
              {it.status === 'error' && <p className="mt-1 text-xs text-status-red">{it.error}</p>}
              {!it.reused && it.textCheckStatus === 'ready' && (it.kind === 'pdf' || it.kind === 'word') && similarityWordCount(it.text) < 50 && (
                <p className="mt-1 text-xs text-amber-600">النص غير كافٍ للفحص</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
