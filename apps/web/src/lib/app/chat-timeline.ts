import type { ChatMessage } from './types';

export type TimelineMessage = ChatMessage & {
  createdAtIso?: string;
};

export type TimelineItem =
  | { kind: 'day'; key: string; label: string }
  | {
      kind: 'message';
      key: string;
      message: TimelineMessage;
      group: 'single' | 'start' | 'middle' | 'end';
      showSender: boolean;
    };

const STACK_MS = 8 * 60 * 1000;

function dayKey(iso: string | undefined): string {
  if (!iso) {
    return 'unknown';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return 'unknown';
  }
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function formatChatDayLabel(iso: string | undefined): string {
  if (!iso) {
    return 'Earlier';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return 'Earlier';
  }
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startThat = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((startToday.getTime() - startThat.getTime()) / 86_400_000);
  if (diffDays === 0) {
    return 'Today';
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  return new Intl.DateTimeFormat('en-NG', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(d);
}

function canStack(a: TimelineMessage, b: TimelineMessage): boolean {
  if (a.from !== b.from || a.from === 'system') {
    return false;
  }
  const ta = a.createdAtIso ? new Date(a.createdAtIso).getTime() : NaN;
  const tb = b.createdAtIso ? new Date(b.createdAtIso).getTime() : NaN;
  if (Number.isNaN(ta) || Number.isNaN(tb)) {
    return false;
  }
  return Math.abs(tb - ta) <= STACK_MS;
}

export function buildChatTimeline(messages: TimelineMessage[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  let lastDay = '';

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) {
      continue;
    }
    const dk = dayKey(message.createdAtIso);
    if (dk !== lastDay) {
      items.push({
        kind: 'day',
        key: `day-${dk}-${index}`,
        label: formatChatDayLabel(message.createdAtIso),
      });
      lastDay = dk;
    }

    const prev = messages[index - 1];
    const next = messages[index + 1];
    const stacksWithPrev = prev ? canStack(prev, message) : false;
    const stacksWithNext = next ? canStack(message, next) : false;

    let group: 'single' | 'start' | 'middle' | 'end' = 'single';
    if (stacksWithPrev && stacksWithNext) {
      group = 'middle';
    } else if (stacksWithPrev) {
      group = 'end';
    } else if (stacksWithNext) {
      group = 'start';
    }

    items.push({
      kind: 'message',
      key: message.id,
      message,
      group,
      showSender: message.from !== 'buyer' && message.from !== 'system' && !stacksWithPrev,
    });
  }

  return items;
}