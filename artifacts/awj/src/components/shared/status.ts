export type StatusTone = 'red' | 'yellow' | 'green';

export const STATUS_LABELS: Record<StatusTone, string> = {
  red: 'يحتاج تدخل',
  yellow: 'يحتاج مراجعة',
  green: 'تمام',
};

export const STATUS_CLASSES: Record<
  StatusTone,
  { text: string; bg: string; soft: string; border: string }
> = {
  red: { text: 'text-status-red', bg: 'bg-status-red', soft: 'bg-status-red-soft', border: 'border-status-red-border' },
  yellow: { text: 'text-status-yellow', bg: 'bg-status-yellow', soft: 'bg-status-yellow-soft', border: 'border-status-yellow-border' },
  green: { text: 'text-status-green', bg: 'bg-status-green', soft: 'bg-status-green-soft', border: 'border-status-green-border' },
};
