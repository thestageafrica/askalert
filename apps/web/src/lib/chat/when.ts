/** Today shows the time, yesterday says so, anything older shows the date. */
export function formatWhen(value: string | null, now = new Date()): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 86_400_000);
  if (days <= 0) return new Intl.DateTimeFormat('en-NG', { hour: '2-digit', minute: '2-digit' }).format(date);
  return days === 1 ? 'Yesterday' : new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short' }).format(date);
}
