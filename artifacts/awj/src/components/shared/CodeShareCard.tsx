import { Copy, Link2 } from 'lucide-react';
import { SiWhatsapp } from 'react-icons/si';
import { useToast } from '@/hooks/use-toast';
import { whatsappShareUrl } from '@/lib/classes';

/** Big join code with copy / copy-link / WhatsApp share buttons. */
export function CodeShareCard({ label, code, link, shareText }: { label: string; code: string; link: string; shareText: string }) {
  const { toast } = useToast();

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `تم نسخ ${what}` });
    } catch {
      toast({ title: 'تعذّر النسخ', variant: 'destructive' });
    }
  }

  return (
    <section className="rounded-2xl border border-primary/30 bg-gradient-to-bl from-primary/15 via-card to-card p-6 sm:p-8">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <div dir="ltr" data-testid="text-join-code" className="font-display text-5xl font-bold tracking-[0.25em] sm:text-6xl">
          {code}
        </div>
        <button
          type="button"
          onClick={() => copy(code, 'الكود')}
          data-testid="button-copy-code"
          aria-label="نسخ الكود"
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-background/40 transition-colors hover:border-primary/60"
        >
          <Copy className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => copy(link, 'الرابط')}
          data-testid="button-copy-link"
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-background/40 px-4 text-sm transition-colors hover:border-primary/60"
        >
          <Link2 className="h-4 w-4" />
          نسخ الرابط
        </button>
        <a
          href={whatsappShareUrl(shareText)}
          target="_blank"
          rel="noreferrer"
          data-testid="link-share-whatsapp"
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#25D366] px-4 text-sm font-medium text-[#062e16] transition-opacity hover:opacity-90"
        >
          <SiWhatsapp className="h-4 w-4" />
          مشاركة على واتساب
        </a>
      </div>
    </section>
  );
}
