/**
 * What a chat list row says and which rows show. Search and filters work on rows that are already loaded: nothing here makes a
 * request, changes the address or stores anything. No imports, so tools/verify runs this file against the real database rows.
 */
export type ChatState = 'quoted' | 'awaiting_payment' | 'paid' | 'cancelled';
export type ChatTab = 'all' | 'unread' | 'awaiting_payment' | 'paid';

export type ChatRow = {
  id: string;
  /** AskAlert's own chat about a request, not a chat with a person. */
  assistant: boolean;
  name: string;
  photoUrl: string | null;
  /** "House cleaning · Deep clean", or the request reference. */
  chip: string;
  state: ChatState | null;
  lastText: string;
  lastKind: 'image' | 'voice' | null;
  lastAt: string | null;
  unread: number;
  pinned: boolean;
  archived: boolean;
};

export const CHAT_TABS: ReadonlyArray<{ value: ChatTab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'awaiting_payment', label: 'Awaiting payment' },
  { value: 'paid', label: 'Paid' },
];

export const STATE_WORDS: Record<ChatState, string> = {
  quoted: 'Quoted',
  awaiting_payment: 'Awaiting payment',
  paid: 'Paid',
  cancelled: 'Cancelled',
};

const SHORT = new Set(['ac', 'tv', 'cctv', 'pop', 'diy']);
/** "ac-servicing" reads "AC servicing". */
export function slugWords(slug: string | null | undefined): string {
  const words = (slug ?? '').split(/[-_\s]+/).filter(Boolean).map((w) => (SHORT.has(w.toLowerCase()) ? w.toUpperCase() : w.toLowerCase()));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function chatChip(input: { categorySlug: string | null; serviceSlug: string | null; ref: string | null }): string {
  const parts = [slugWords(input.categorySlug), slugWords(input.serviceSlug)].filter((p, i, all) => p && all.indexOf(p) === i);
  return parts.join(' · ') || (input.ref ? `Request ${input.ref}` : 'Chat');
}

/** The last message on one line. A photo or voice note shows an icon beside its name. */
export function chatPreview(row: Pick<ChatRow, 'lastText' | 'lastKind'>): { icon: 'image' | 'voice' | null; text: string } {
  const text = row.lastText.replace(/\s*[\n•]+\s*/g, ' · ').replace(/^ · /, '').trim();
  if (row.lastKind === 'image') return { icon: 'image', text: text && text !== 'Photo' ? `Photo: ${text}` : 'Photo' };
  if (row.lastKind === 'voice') return { icon: 'voice', text: 'Voice note' };
  return { icon: null, text: text || 'No messages yet' };
}

const inTab = (row: ChatRow, tab: ChatTab): boolean => tab === 'all' || (tab === 'unread' ? row.unread > 0 : row.state === tab);

/** Rows for this tab and search, pinned first, then newest first. */
export function visibleChats(rows: readonly ChatRow[], view: { tab: ChatTab; query: string; archived: boolean }): ChatRow[] {
  const wanted = view.query.trim().toLowerCase();
  const time = (row: ChatRow) => (row.lastAt ? Date.parse(row.lastAt) || 0 : 0);
  return rows
    .filter((row) => row.archived === view.archived && inTab(row, view.tab))
    .filter((row) => !wanted || row.name.toLowerCase().includes(wanted) || row.chip.toLowerCase().includes(wanted))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || time(b) - time(a));
}

export function emptyLine(view: { tab: ChatTab; query: string; archived: boolean }): string {
  if (view.query.trim()) return 'No chat matches that name or request.';
  if (view.archived) return 'No archived chats.';
  return { all: 'No chats here.', unread: 'You have read everything.', awaiting_payment: 'No chat is waiting for a payment.', paid: 'No paid bookings yet.' }[view.tab];
}
