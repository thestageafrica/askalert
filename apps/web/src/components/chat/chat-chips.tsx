import { cn } from '@askalert/ui';
import { STATE_WORDS, type ChatState } from '../../lib/chat/chat-list';

const TONE: Record<ChatState, string> = {
  quoted: 'border-border bg-card-muted text-foreground',
  awaiting_payment: 'border-orange-500/40 bg-orange-500/15 text-foreground',
  paid: 'border-success/40 bg-success/15 text-foreground',
  cancelled: 'border-border bg-transparent text-muted-foreground',
};

/** Where the booking is. Always in words, so the colour is never the only sign. */
export function StateChip({ state }: { state: ChatState }) {
  return <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-bold', TONE[state])}>{STATE_WORDS[state]}</span>;
}

export function MediaIcon({ kind }: { kind: 'image' | 'voice' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {kind === 'image' ? (
        <><rect x="3.5" y="5" width="17" height="14" rx="3" /><circle cx="9" cy="10.5" r="1.4" /><path d="m5 17 4.5-4.5 3 3 2.5-2.5L19 17" /></>
      ) : (
        <><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" /></>
      )}
    </svg>
  );
}
