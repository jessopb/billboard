export const MB = 1024 * 1024;
export const inMB = (bytes: number) => (bytes < MB / 10 && bytes > 0 ? 'Under 0.1 MB' : `${(bytes / MB).toLocaleString(undefined, { maximumFractionDigits: bytes < 10 * MB ? 1 : 0 })} MB`);

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const REMIND_DAYS = 14;

/** `date` is a day, without a time or time zone. */
export function renewalOf(date: string | null): { text: string; due: boolean; tone: string } {
  if (!date) return { text: 'Not set', due: false, tone: '' };
  const start = new Date(`${date}T00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((start.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return { text: `${day.format(start)}, overdue`, due: true, tone: 'failed' };
  return { text: day.format(start), due: days <= REMIND_DAYS, tone: days <= REMIND_DAYS ? 'unsaved' : '' };
}
