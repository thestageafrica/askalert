'use client';

import { cn } from '@askalert/ui';
import { Avatar } from './avatar';
import { ChatMessageBody, chatBodyIsStructured } from './chat-message-body';
import type { TimelineMessage } from '../../lib/app/chat-timeline';

export function ChatDayPill({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-2">
      <span className="rounded-full border border-border/70 bg-card/90 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground shadow-sm">
        {label}
      </span>
    </div>
  );
}

export function ChatBubble({
  message,
  group,
  showSender,
  peerName,
  peerPhotoUrl,
  selfFrom = 'buyer',
}: {
  message: TimelineMessage;
  group: 'single' | 'start' | 'middle' | 'end';
  showSender: boolean;
  peerName: string;
  /** Mode-scoped approved photo for the peer side of the thread. */
  peerPhotoUrl?: string | null;
  /** Role that aligns to the right (buyer app vs vendor chat). */
  selfFrom?: TimelineMessage['from'];
}) {
  const mine = message.from === selfFrom;
  const system = message.from === 'system';
  const agent = message.from === 'agent';
  const structured = chatBodyIsStructured(message.text);

  const tightTop = group === 'middle' || group === 'end';
  const tightBottom = group === 'start' || group === 'middle';
  const radiusMine =
    group === 'single'
      ? 'rounded-[1.25rem] rounded-br-md'
      : group === 'start'
        ? 'rounded-[1.25rem] rounded-br-sm'
        : group === 'middle'
          ? 'rounded-2xl rounded-r-sm'
          : 'rounded-[1.25rem] rounded-tr-sm rounded-br-md';

  const radiusTheir =
    group === 'single'
      ? 'rounded-[1.25rem] rounded-bl-md'
      : group === 'start'
        ? 'rounded-[1.25rem] rounded-bl-sm'
        : group === 'middle'
          ? 'rounded-2xl rounded-l-sm'
          : 'rounded-[1.25rem] rounded-tl-sm rounded-bl-md';

  return (
    <div
      className={cn(
        'flex gap-2',
        mine ? 'justify-end' : 'justify-start',
        tightTop ? '-mt-1' : 'mt-0',
        tightBottom ? 'mb-0' : 'mb-1',
      )}
    >
      {!mine && !system ? (
        <div className={cn(!showSender && 'invisible')} aria-hidden={!showSender}>
          <Avatar
            name={peerName}
            kind={agent ? 'assistant' : 'user'}
            photoUrl={peerPhotoUrl}
            size="sm"
          />
        </div>
      ) : null}
      <div
        className={cn(
          'max-w-[min(100%,20rem)] px-3.5 py-2.5 text-sm leading-relaxed shadow-sm lg:max-w-[min(72%,26rem)]',
          system
            ? 'w-full rounded-2xl bg-card-muted/80 text-center text-muted-foreground'
            : mine
              ? cn('bg-orange-500 text-navy-900', radiusMine)
              : agent
                ? cn('bg-navy-950 text-surface', radiusTheir)
                : cn('border border-border bg-card text-foreground', radiusTheir),
          structured && !mine && 'px-2 py-2',
        )}
      >
        {showSender && !system ? (
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wide opacity-70">
            {agent ? 'AskAlert assistant' : peerName}
          </p>
        ) : null}
        {message.media?.length ? (
          <div className="mb-2 grid gap-2">
            {message.media.map((item) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={item.id}
                src={item.url}
                alt="Chat attachment"
                className="max-h-52 w-full rounded-xl object-cover"
              />
            ))}
          </div>
        ) : null}
        <ChatMessageBody
          text={message.text}
          variant={system ? 'system' : mine ? 'buyer' : agent ? 'agent' : 'vendor'}
        />
        {message.filtered ? (
          <p className="mt-1 text-[10px] font-semibold opacity-80">Contact details hidden</p>
        ) : null}
        {!system ? (
          <p
            className={cn(
              'mt-1 flex items-center gap-1 text-[10px] opacity-70',
              mine ? 'justify-end' : 'justify-start',
            )}
          >
            <span>{message.at}</span>
            {mine ? (
              <span
                aria-label={message.readAt ? 'Read' : message.deliveredAt ? 'Delivered' : 'Sent'}
                className={cn(message.readAt ? 'text-orange-400' : 'opacity-60')}
              >
                {message.readAt ? '✓✓' : message.deliveredAt ? '✓✓' : '✓'}
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}