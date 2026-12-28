'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '@askalert/ui';
import { chatPhotoUrl } from '../../lib/app/chat-photo';
import { buildChatTimeline, type TimelineMessage } from '../../lib/app/chat-timeline';
import { onNewMessages, type Outgoing } from '../../lib/chat/chat-flow';
import { ChatBubble, ChatDayPill } from '../app/chat-bubble';
import { LocalPhoto } from './composer';
import { ImageViewer } from './image-viewer';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
const useBrowserLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export type MessageListProps = {
  mode: 'buyer' | 'vendor';
  messages: TimelineMessage[];
  peerName: string;
  peerPhotoUrl: string | null;
  requestHref: string | null;
  onReport?: (messageId: string, hidden: boolean) => void;
  more: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  outgoing: Outgoing<File>[];
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
  /** Above the first and below the last message. */
  before?: ReactNode;
  after?: ReactNode;
};

export function MessageList(p: MessageListProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const seen = useRef<{ last: string | null; first: string | null; height: number }>({ last: null, first: null, height: 0 });
  const [fresh, setFresh] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const timeline = useMemo(() => buildChatTimeline(p.messages), [p.messages]);
  const photos = useMemo(() => p.messages.flatMap((m) => (m.photos ?? []).filter((x) => x.kind === 'image' && x.path).map((x) => ({
    id: x.id, alt: m.from === p.mode ? 'Photo you sent' : `Photo from ${p.peerName}`, load: () => chatPhotoUrl(x.path ?? ''),
  }))), [p.messages, p.mode, p.peerName]);

  const toBottom = useCallback((smooth: boolean) => {
    const el = scroller.current;
    const calm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el?.scrollTo({ top: el.scrollHeight, behavior: smooth && !calm ? 'smooth' : 'auto' });
    setFresh(false);
  }, []);

  const last = p.messages[p.messages.length - 1];
  const first = p.messages[0]?.id ?? null;
  useBrowserLayout(() => {
    const el = scroller.current;
    if (!el) return;
    const before = seen.current;
    if (before.first && first !== before.first && last?.id === before.last) {
      // Older messages came in above: stay on the message that was being read.
      el.scrollTop += el.scrollHeight - before.height;
    } else if (last && last.id !== before.last) {
      const move = onNewMessages({ firstLoad: before.last === null, atBottom: atBottom.current, lastIsMine: last.from === p.mode });
      if (move === 'pill') setFresh(true);
      else toBottom(move === 'follow');
    }
    seen.current = { last: last?.id ?? null, first, height: el.scrollHeight };
  }, [first, last, p.mode, toBottom]);
  useEffect(() => {
    if (p.outgoing.length > 0) toBottom(true);
  }, [p.outgoing.length, toBottom]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atBottom.current) setFresh(false);
    if (el.scrollTop < 160 && p.more && !p.loadingOlder) p.onLoadOlder();
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={onScroll} tabIndex={0} role="log" aria-label={`Messages with ${p.peerName}`} aria-live="polite" className={cn('aa-scroll h-full overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-4 lg:px-5', FOCUS)}>
        {p.more ? (
          <p className="text-center">
            <button type="button" onClick={p.onLoadOlder} disabled={p.loadingOlder} className={cn('min-h-11 rounded-full px-4 text-xs font-bold text-orange-text disabled:text-muted-foreground', FOCUS)}>
              {p.loadingOlder ? 'Loading older messages' : 'Load older messages'}
            </button>
          </p>
        ) : p.before}
        {timeline.map((item) => item.kind === 'day' ? <ChatDayPill key={item.key} label={item.label} /> : (
          <ChatBubble key={item.key} message={item.message} group={item.group} showSender={item.showSender} peerName={p.peerName} peerPhotoUrl={p.peerPhotoUrl}
            selfFrom={p.mode} requestHref={p.requestHref} onReportMistake={p.onReport} onOpenPhoto={setViewing} />
        ))}
        {p.outgoing.map((item) => <OutgoingBubble key={item.id} item={item} mode={p.mode} onRetry={p.onRetry} onDiscard={p.onDiscard} />)}
        {p.after}
      </div>
      {fresh ? (
        <button type="button" onClick={() => toBottom(true)} className={cn('absolute bottom-3 left-1/2 min-h-11 -translate-x-1/2 rounded-full bg-navy-950 px-5 text-sm font-bold text-surface shadow-lg dark:bg-orange-500 dark:text-navy-900', FOCUS)}>
          New messages <span aria-hidden>↓</span>
        </button>
      ) : null}
      {viewing ? <ImageViewer images={photos} startId={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}

/** A message this person has just written: on its way, or not sent with a reason and what to do. */
export function OutgoingBubble({ item, mode, onRetry, onDiscard }: { item: Outgoing<File>; mode: 'buyer' | 'vendor'; onRetry: (id: string) => void; onDiscard: (id: string) => void }) {
  const failed = item.state === 'failed';
  const act = cn('min-h-11 px-1 text-xs font-bold underline underline-offset-2', FOCUS);
  return (
    <div className="mt-2 flex justify-end">
      <div className={cn('max-w-[min(100%,20rem)] rounded-[1.25rem] rounded-br-md border px-3.5 py-2.5 text-sm', failed ? 'border-danger/60 bg-card text-foreground' : 'border-transparent bg-orange-500/70 text-navy-900')}>
        {item.photo ? <LocalPhoto file={item.photo} alt="Photo you are sending" className="mb-1 max-h-48 w-full rounded-xl object-cover" /> : null}
        {item.text ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</p> : null}
        {failed ? (
          <div role="alert">
            <p className="mt-1 text-xs font-semibold">Not sent. {item.problem}</p>
            <div className="flex flex-wrap gap-3">
              {item.upgrade ? <Link href={mode === 'vendor' ? '/vendor/plan/' : '/app/plan/'} className={cn(act, 'inline-flex items-center')}>Upgrade or add credit</Link> : null}
              <button type="button" className={act} onClick={() => onRetry(item.id)}>Try again</button>
              <button type="button" className={act} onClick={() => onDiscard(item.id)}>Delete</button>
            </div>
          </div>
        ) : <p className="mt-1 text-right text-[11px] font-semibold" role="status">Sending</p>}
      </div>
    </div>
  );
}
