/** What the Dispute/Support screens say about a case. Pure, so it can be tested. */
import type { SupportCase } from './support-remote';

export type CaseTab = 'open' | 'closed' | 'all';
export type Tone = 'action' | 'wait' | 'done';

export function isOpenCase(item: Pick<SupportCase, 'status'>): boolean {
  return item.status === 'open' || item.status === 'under_review' || item.status === 'in_progress';
}

/** A short reference the person can quote to support. */
export function caseRef(item: Pick<SupportCase, 'kind' | 'id'>): string {
  return `${item.kind === 'claim' ? 'DS' : 'SP'}-${item.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}

export function lastActivityAt(item: Pick<SupportCase, 'created_at' | 'messages'>): string {
  return item.messages.at(-1)?.created_at ?? item.created_at;
}

/** The last word was somebody else's, on a case that is still open. */
export function needsYourReply(item: Pick<SupportCase, 'status' | 'messages'>): boolean {
  const last = item.messages.at(-1);
  return isOpenCase(item) && last !== undefined && !last.mine;
}

/** The word on the chip: whose turn it is matters more than our own stage names. */
export function caseChip(item: Pick<SupportCase, 'status' | 'messages'>): SupportCase['status'] | 'waiting' {
  return needsYourReply(item) ? 'waiting' : item.status;
}

export function caseNote(item: SupportCase): { text: string; tone: Tone } {
  if (item.joined_ref) return { text: `Joined with ${item.joined_ref}`, tone: 'done' };
  if (!isOpenCase(item)) return { text: item.status === 'closed' ? 'Closed' : item.kind === 'claim' ? 'Decided' : 'Answered', tone: 'done' };
  if (needsYourReply(item)) {
    const who = item.messages.at(-1)?.role === 'admin' ? 'AskAlert replied' : 'The other side replied';
    return { text: `${who}. Your turn`, tone: 'action' };
  }
  return { text: 'Waiting for AskAlert', tone: 'wait' };
}

export function caseSteps(item: Pick<SupportCase, 'kind' | 'status'>): { steps: readonly string[]; current: number } {
  const steps = item.kind === 'claim' ? (['Sent', 'Under review', 'Decision'] as const) : (['Sent', 'In progress', 'Answered'] as const);
  const current = item.status === 'open' ? 0 : item.status === 'resolved' || item.status === 'closed' ? 2 : 1;
  return { steps, current };
}

export function tabCounts(items: readonly SupportCase[]): Record<CaseTab, number> {
  const open = items.filter(isOpenCase).length;
  return { open, closed: items.length - open, all: items.length };
}

/** Newest activity first. Search looks at the subject, the story, the job and the reference. */
export function filterCases(items: readonly SupportCase[], tab: CaseTab, query: string): SupportCase[] {
  const q = query.trim().toLowerCase();
  return items
    .filter((c) => tab === 'all' || isOpenCase(c) === (tab === 'open'))
    .filter(
      (c) =>
        !q ||
        [c.subject, c.message, c.job_title, c.job_ref, caseRef(c)].some((field) => field?.toLowerCase().includes(q)),
    )
    .sort((a, b) => Date.parse(lastActivityAt(b)) - Date.parse(lastActivityAt(a)));
}

const LAGOS = 'Africa/Lagos';
const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: LAGOS }).format(new Date(iso));

/** "Just now", "5 min ago", "3 h ago", "Yesterday", then a date. */
export function relativeTime(iso: string, now: number): string {
  const ms = now - Date.parse(iso);
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  if (min < 60 * 24 && dayKey(iso) === dayKey(new Date(now).toISOString())) return `${Math.floor(min / 60)} h ago`;
  if (dayKey(iso) === dayKey(new Date(now - 86_400_000).toISOString())) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: LAGOS });
}

export function dayLabel(iso: string, now: number): string {
  if (dayKey(iso) === dayKey(new Date(now).toISOString())) return 'Today';
  if (dayKey(iso) === dayKey(new Date(now - 86_400_000).toISOString())) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-NG', { dateStyle: 'medium', timeZone: LAGOS });
}

export function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit', timeZone: LAGOS });
}

/** Messages in order, with a day heading before the first message of each day. */
export function groupByDay<T extends { created_at: string }>(messages: readonly T[], now: number): { label: string; items: T[] }[] {
  const groups: { key: string; label: string; items: T[] }[] = [];
  for (const m of messages) {
    const key = dayKey(m.created_at);
    const last = groups.at(-1);
    if (last?.key === key) last.items.push(m);
    else groups.push({ key, label: dayLabel(m.created_at, now), items: [m] });
  }
  return groups.map(({ label, items }) => ({ label, items }));
}
