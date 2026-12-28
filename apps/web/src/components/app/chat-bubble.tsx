'use client';

import { cn } from '@askalert/ui';
import { Avatar } from './avatar';
import { ChatMessageBody, chatBodyIsStructured } from './chat-message-body';
import { ChatPhotoGrid } from './chat-photos';
import { isMediaOnlyText } from '../../lib/app/chat-photo';
import { parseAddressCard } from '../../lib/app/address-card';
import { ownMessageWasHidden } from '../../lib/app/hidden-message';
import { REPORT_PROBLEM, WRONGLY_HIDDEN } from '../../lib/app/report-problem';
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

const REQUEST_LINE = /^Re: request ([^\n]{1,40})\n/;

/** Who is speaking, never borrowed from the other side of the chat. */
function senderLabel(from: TimelineMessage['from'], peerName: string): string {
  if (from === 'agent') return 'AskAlert assistant';
  if (from === 'staff') return 'AskAlert team';
  return peerName;
}

export function ChatBubble({
  message,
  group,
  showSender,
  peerName,
  peerPhotoUrl,
  selfFrom = 'buyer',
  requestHref,
  onReportMistake,
  onOpenPhoto,
}: {
  message: TimelineMessage;
  group: 'single' | 'start' | 'middle' | 'end';
  showSender: boolean;
  peerName: string;
  /** Mode-scoped approved photo for the peer side of the thread. */
  peerPhotoUrl?: string | null;
  /** Role that aligns to the right (buyer app vs vendor chat). */
  selfFrom?: TimelineMessage['from'];
  /** Where a request reference in a team message leads. */
  requestHref?: string | null;
  /** Set in Relay chats: opens "Report a problem" for this message. hidden: it is your own, and was hidden or held. */
  onReportMistake?: (messageId: string, hidden: boolean) => void;
  onOpenPhoto: (photoId: string) => void;
}) {
  const mine = message.from === selfFrom;
  const ownHidden = ownMessageWasHidden(message, selfFrom);
  const system = message.from === 'system';
  const agent = message.from === 'agent';
  const staff = message.from === 'staff';
  const refMatch = REQUEST_LINE.exec(message.text);
  const requestRef = refMatch ? (refMatch[1] ?? '').trim() : null;
  const rawText = refMatch ? message.text.slice(refMatch[0].length) : message.text;
  const hasPhotos = Boolean(message.photos?.length);
  const words = hasPhotos && isMediaOnlyText(rawText) ? '' : rawText;
  // What was said in a voice note opens inside its player.
  const voice = Boolean(message.photos?.some((photo) => photo.kind === 'voice'));
  const text = voice ? '' : words;
  const structured = chatBodyIsStructured(text);
  const addressCard = system ? parseAddressCard(text) : null;

  const tightTop = group === 'middle' || group === 'end';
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
        // Bubbles from one sender in a row sit close; a new sender or a pause opens a clear gap.
        tightTop ? 'mt-1' : 'mt-4 first:mt-0',
      )}
    >
      {!mine && !system ? (
        <div className={cn(!showSender && 'invisible')} aria-hidden={!showSender}>
          <Avatar
            name={peerName}
            kind={agent || staff ? 'assistant' : 'user'}
            photoUrl={staff || agent ? undefined : peerPhotoUrl}
            size="sm"
          />
        </div>
      ) : null}
      <div
        className={cn(
          'min-w-0 max-w-[min(100%,20rem)] overflow-hidden px-3.5 py-2.5 text-sm leading-relaxed shadow-sm lg:max-w-[min(72%,26rem)]',
          system
            ? 'w-full rounded-2xl bg-card-muted/80 text-center text-muted-foreground'
            : mine
              ? cn('bg-orange-500 text-navy-900', radiusMine)
              : agent
                ? cn('bg-navy-950 text-surface', radiusTheir)
                : staff
                  ? cn('border border-orange-500/40 bg-orange-500/10 text-foreground', radiusTheir)
                : cn('border border-border bg-card text-foreground', radiusTheir),
          structured && !mine && 'px-2 py-2',
        )}
      >
        {showSender && !system && !mine ? (
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wide opacity-70">
            {senderLabel(message.from, peerName)}
            {staff ? <span className="ml-1.5 rounded-full bg-orange-500 px-1.5 py-0.5 text-[9px] text-navy-900">Team</span> : null}
          </p>
        ) : null}
        {requestRef ? (
          requestHref ? (
            <a
              href={requestHref}
              className="mb-1.5 inline-flex min-h-8 items-center gap-1 rounded-full border border-border/70 bg-card px-2.5 text-[11px] font-bold text-foreground hover:border-orange-500/50"
            >
              Request {requestRef} ›
            </a>
          ) : (
            <span className="mb-1.5 inline-flex min-h-8 items-center rounded-full border border-border/70 bg-card px-2.5 text-[11px] font-bold text-foreground">
              Request {requestRef}
            </span>
          )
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
        {hasPhotos ? (
          <div className={cn(text ? 'mb-2' : 'mb-0.5')}>
            <ChatPhotoGrid photos={message.photos ?? []} mine={mine} transcript={voice ? words : ''} onOpen={onOpenPhoto} />
          </div>
        ) : null}
        {addressCard ? (
          <dl className="space-y-1 rounded-xl border border-border bg-card px-3 py-2.5 text-left text-foreground">
            <p className="text-sm font-extrabold">{addressCard.title}</p>
            {addressCard.rows.map((row) => (
              <div key={row.label}>
                <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{row.label}</dt>
                <dd className="text-sm [overflow-wrap:anywhere]">{row.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
        <ChatMessageBody
          text={text}
          variant={system ? 'system' : mine ? 'buyer' : agent ? 'agent' : 'vendor'}
        />
        )}
        {message.filtered ? (
          <p className="mt-1 text-[10px] font-semibold opacity-80">Some details hidden</p>
        ) : null}
        {message.notice ? <p className="mt-1 text-xs font-semibold">{message.notice}</p> : null}
        {ownHidden && onReportMistake ? (
          <button
            type="button"
            className="mt-1 flex min-h-11 items-center text-left text-xs font-bold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-900"
            onClick={() => onReportMistake(message.id, true)}
          >
            {WRONGLY_HIDDEN}
          </button>
        ) : null}
        {!system ? (
          <p
            className={cn(
              'mt-1 flex items-center gap-1.5 text-[11px] font-medium opacity-80',
              mine ? 'justify-end' : 'justify-start',
            )}
          >
            <span>{message.at}</span>
            {mine && !message.notice && !hasPhotos ? <span>{message.readAt ? 'Read' : message.deliveredAt ? 'Delivered' : 'Sent'}</span> : null}
          </p>
        ) : null}
      </div>
      {onReportMistake && !system ? (
        <button
          type="button"
          className={cn(
            'flex size-11 shrink-0 items-center justify-center self-end rounded-full text-muted-foreground transition hover:bg-orange-500/10 hover:text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
            mine && 'order-first',
          )}
          aria-label={`${REPORT_PROBLEM} with this message`}
          title={REPORT_PROBLEM}
          onClick={() => onReportMistake(message.id, ownHidden)}
        >
          <span aria-hidden>⋯</span>
        </button>
      ) : null}
    </div>
  );
}