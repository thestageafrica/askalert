/** Prompt 55 desk helpers: window countdown, failure copy, poll merge. */

export const FREEFORM_WINDOW_MS = 24 * 60 * 60 * 1000;
export const FREEFORM_MARGIN_MS = 5 * 60 * 1000;

export type DeskMessage = {
  id: string;
  threadId: string;
  seq: number;
  senderRole: string;
  authorAdminId: string | null;
  direction: string | null;
  kind: string | null;
  body: string;
  status: string;
  failReason: string | null;
  errorCode: string | null;
  retryable: boolean;
  channelMessageId: string | null;
  createdAt: string;
  isInternal?: boolean;
};

export type DeskThread = {
  /** A request from this number is saved and has not gone to vendors, because the number has no account. */
  waitingForAccount?: boolean;
  id: string;
  requestId: string;
  humanControlled: boolean;
  needsReply: boolean;
  deskStatus: string;
  deskSeq: number;
  lastInboundAt: string | null;
  updatedAt: string;
  phoneLast4: string;
  profileName: string | null;
  captureStep: string | null;
  assignedTo: string | null;
  tags: string[];
  /** buyer | vendor — from threads.party_role when present */
  partyRole?: string | null;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  lastMessageDirection: string | null;
  unreadCount: number;
  waitingMs: number;
  lastReadSeq: number;
};

export type DeskQueueFilter =
  | 'all'
  | 'mine'
  | 'unassigned'
  | 'needs_human'
  | 'bot_active'
  | 'resolved'
  | 'vendor';

export function isVendorThread(thread: Pick<DeskThread, 'tags'> & { partyRole?: string | null }): boolean {
  if (thread.partyRole === 'vendor') return true;
  return thread.tags.some((tag) => tag.trim().toLowerCase() === 'vendor');
}

export function freeformWindowRemainingMs(
  lastInboundAt: string | null | undefined,
  nowMs = Date.now(),
): number {
  if (!lastInboundAt) return 0;
  const inbound = Date.parse(lastInboundAt);
  if (Number.isNaN(inbound)) return 0;
  const closesAt = inbound + FREEFORM_WINDOW_MS - FREEFORM_MARGIN_MS;
  return Math.max(0, closesAt - nowMs);
}

export function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return 'Closed';
  const totalMinutes = Math.floor(remainingMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

export function mapFailReason(errorCode: string | null | undefined): string {
  switch (errorCode) {
    case '131047':
      return 'The 24-hour window has closed. Send an approved template instead.';
    case '131026':
      return 'Message could not be delivered to this number.';
    case '130429':
    case '80007':
      return 'WhatsApp rate limit hit. Try again shortly.';
    case '131049':
      return 'Marketing message limit reached.';
    case 'ambiguous_timeout':
      return 'Send timed out. Do not retry automatically.';
    default:
      return errorCode ? `Send failed (${errorCode}).` : 'Send failed.';
  }
}

export function isRetrySafe(errorCode: string | null | undefined, retryable: boolean): boolean {
  if (!retryable) return false;
  if (errorCode === 'ambiguous_timeout') return false;
  if (errorCode === '131047' || errorCode === '131026') return false;
  return true;
}

export function mergeMessagesById(
  existing: DeskMessage[],
  incoming: DeskMessage[],
): DeskMessage[] {
  const map = new Map<string, DeskMessage>();
  for (const row of existing) map.set(row.id, row);
  for (const row of incoming) map.set(row.id, row);
  return Array.from(map.values()).sort((a, b) => a.seq - b.seq || a.createdAt.localeCompare(b.createdAt));
}

export function mergeThreadsById(existing: DeskThread[], incoming: DeskThread[]): DeskThread[] {
  const map = new Map<string, DeskThread>();
  for (const row of existing) map.set(row.id, row);
  for (const row of incoming) map.set(row.id, row);
  return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function authorLabel(senderRole: string): string {
  switch (senderRole) {
    case 'buyer':
      return 'Buyer';
    case 'vendor':
      return 'Vendor';
    case 'admin':
      return 'Admin';
    case 'system':
      return 'System';
    case 'bot':
    case 'agent':
      return 'Bot';
    default:
      return senderRole;
  }
}

export function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-NG', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function threadMatchesQueueFilter(
  thread: DeskThread,
  filter: DeskQueueFilter,
  adminId: string | null | undefined,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'mine':
      return Boolean(adminId && thread.assignedTo === adminId);
    case 'unassigned':
      return thread.assignedTo == null && thread.deskStatus !== 'resolved';
    case 'needs_human':
      return (
        thread.deskStatus === 'needs_human' ||
        (thread.humanControlled && thread.needsReply)
      );
    case 'bot_active':
      return thread.deskStatus === 'bot_active';
    case 'resolved':
      return thread.deskStatus === 'resolved';
    case 'vendor':
      return isVendorThread(thread);
  }
}

export function filterDeskThreads(
  threads: DeskThread[],
  filter: DeskQueueFilter,
  opts: { adminId?: string | null; query?: string },
): DeskThread[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  return threads.filter((thread) => {
    if (!threadMatchesQueueFilter(thread, filter, opts.adminId)) return false;
    if (!q) return true;
    const haystack = [
      thread.profileName ?? '',
      thread.requestId,
      thread.phoneLast4,
      thread.lastMessagePreview ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function fillCannedVariables(
  body: string,
  vars: { name?: string; request_ref?: string },
): string {
  return body
    .replaceAll('{{name}}', vars.name ?? '')
    .replaceAll('{{request_ref}}', vars.request_ref ?? '');
}

export function formatWaiting(waitingMs: number): string {
  if (waitingMs <= 0) return '0m';
  const totalMinutes = Math.floor(waitingMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}
