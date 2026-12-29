'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Button, cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  PHOTO_TYPES,
  addCasePhoto,
  canReopen,
  canReply,
  markCaseRead,
  moneyLabel,
  replyToCase,
  type SupportCase,
  type SupportMode,
} from '../../lib/app/support-remote';
import { caseChip, caseRef, caseSteps, groupByDay, timeOfDay } from '../../lib/app/support-view';
import { Avatar } from '../app/avatar';
import { ProgressSteps } from '../app/list-card';
import { CasePhotos } from './case-photos';
import { CaseRating } from './case-rating';
import { ReopenCase } from './reopen-case';
import { DisputeDeadlines, DisputeDecision } from './dispute-outcome';
import { ChevronLeftIcon, ClockIcon, LinkIcon, PaperclipIcon, SendIcon } from './icons';
import { StatusBadge } from './status-badge';

type Role = SupportCase['messages'][number]['role'];

function who(role: Role, mine: boolean, mode: SupportMode): string {
  if (mine) return 'You';
  if (role === 'admin') return 'AskAlert';
  return role === 'vendor' ? 'Vendor' : mode === 'vendor' ? 'Buyer' : 'Buyer';
}

function Bubble({ name, role, mine, body, at, photoUrl, children }: { name: string; role: Role; mine: boolean; body: string; at: string; photoUrl?: string | null; children?: React.ReactNode }) {
  return (
    <li className={cn('flex gap-2', mine ? 'flex-row-reverse' : 'flex-row')}>
      <span className="mt-5 shrink-0">
        <Avatar name={name} kind={role === 'admin' ? 'team' : 'user'} photoUrl={photoUrl} size="sm" />
      </span>
      <div className={cn('flex max-w-[82%] flex-col', mine ? 'items-end' : 'items-start')}>
        <p className="mb-1 px-1 text-[11px] font-bold text-muted-foreground">
          {name} · {timeOfDay(at)}
        </p>
        <div
          className={cn(
            'rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed text-foreground',
            mine ? 'rounded-tr-md border border-orange-500/25 bg-orange-500/12' : 'rounded-tl-md border border-border/60 bg-card-muted',
          )}
        >
          <p className="whitespace-pre-line break-words">{body}</p>
        </div>
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </li>
  );
}

export function CaseDetail({
  item,
  mode,
  now,
  onBack,
  onChanged,
}: {
  item: SupportCase;
  mode: SupportMode;
  now: number;
  onBack: () => void;
  onChanged: () => Promise<void>;
}) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState<'reply' | 'photo' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const { steps, current } = caseSteps(item);
  const openedByMe = item.opened_by === mode;
  const groups = groupByDay(item.messages, now);

  useEffect(() => {
    setBody('');
    setError(null);
  }, [item.id]);

  // Opening it reads it. The list is read again once, so the "New" mark goes.
  useEffect(() => {
    const client = authClient();
    if (item.unread && client) void markCaseRead(client, item).then((r) => (r.ok ? onChanged() : undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each new message, not for each new item object
  }, [item.id, item.messages.length, item.unread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [item.messages.length]);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight, 140)}px`;
  }, [body]);

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const client = authClient();
    if (!client || body.trim().length < 2 || busy) return;
    setBusy('reply');
    setError(null);
    const result = await replyToCase(client, item, body.trim());
    if (result.ok) {
      setBody('');
      await onChanged();
    } else setError(result.error);
    setBusy(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void send();
  };

  const bookingHref = item.request_id
    ? mode === 'buyer'
      ? `/app/request/open/?id=${item.request_id}`
      : item.booking_id
        ? `/vendor/bookings/detail/?id=${item.request_id}`
        : '/vendor/leads/'
    : null;

  return (
    <section aria-label={`Case ${caseRef(item)}`} className="flex flex-col overflow-hidden rounded-[1.5rem] border border-border/70 bg-card shadow-sm lg:h-full">
      <header className="flex items-start gap-2 border-b border-border/60 px-3 py-3 sm:px-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to all cases"
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 lg:hidden"
        >
          <ChevronLeftIcon />
        </button>
        <div className="min-w-0 flex-1 py-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
            {item.kind === 'claim' ? 'Dispute' : 'Support'} · {caseRef(item)}
          </p>
          <h2 className="mt-0.5 break-words text-base font-extrabold leading-snug text-foreground sm:text-lg">
            {item.subject || item.job_title || 'Reported issue'}
          </h2>
        </div>
        <StatusBadge status={caseChip(item)} className="mt-1" />
      </header>

      <div className="flex-1 space-y-5 px-3 py-5 sm:px-5 lg:overflow-y-auto">
        {item.payout_frozen ? (
          <p role="status" className="flex gap-3 rounded-2xl border border-warning/50 bg-warning/10 p-3.5 text-sm text-foreground">
            <ClockIcon className="mt-0.5 shrink-0" />
            <span>
              <span className="font-extrabold">
                {mode === 'vendor' ? 'Your earnings on this job are paused.' : 'Payment to the vendor is paused.'}
              </span>{' '}
              It stays that way until AskAlert decides this case. We will tell you the moment it is decided.
            </span>
          </p>
        ) : null}

        {item.job_title || bookingHref ? (
          <div className="flex items-center gap-3 rounded-2xl bg-card-muted p-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-muted-foreground">
              <LinkIcon size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">About</p>
              <p className="truncate text-sm font-bold text-foreground">{item.job_title ?? 'Your request'}</p>
              {item.job_ref ? <p className="text-xs text-muted-foreground">{item.job_ref}</p> : null}
            </div>
            {bookingHref ? (
              <Link href={bookingHref} className="inline-flex min-h-11 shrink-0 items-center px-2 text-sm font-bold text-orange-text">
                {mode === 'vendor' && !item.booking_id ? 'View leads' : 'View job'} ›
              </Link>
            ) : null}
          </div>
        ) : null}

        {item.money ? <p className="text-sm text-muted-foreground">Payment: <span className="font-bold text-foreground">{moneyLabel(item.money)}</span></p> : null}
        {item.joined_ref ? (
          <p role="status" className="rounded-2xl bg-card-muted p-3.5 text-sm text-foreground">
            We joined this with <span className="font-extrabold">{item.joined_ref}</span>, so everything is in one place. Carry on there.
          </p>
        ) : null}

        <ProgressSteps label="Case progress" steps={steps} current={current} />

        <DisputeDeadlines item={item} now={now} />
        <DisputeDecision key={item.id} item={item} now={now} onChanged={onChanged} />

        <ol className="space-y-4">
          <Bubble
            name={who(item.opened_by, openedByMe, mode)}
            role={item.opened_by}
            mine={openedByMe}
            body={item.message}
            at={item.created_at}
            photoUrl={item.messages.find((m) => m.role === item.opened_by)?.avatar_url ?? null}
          >
            <CasePhotos photos={item.photos} />
          </Bubble>
          {groups.map((group) => (
            <li key={group.label} className="space-y-4">
              <p className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <span className="h-px flex-1 bg-border/70" aria-hidden />
                {group.label}
                <span className="h-px flex-1 bg-border/70" aria-hidden />
              </p>
              <ol className="space-y-4" aria-live="polite">
                {group.items.map((m) => (
                  <Bubble key={m.id} name={who(m.role, m.mine, mode)} role={m.role} mine={m.mine} body={m.body} at={m.created_at} photoUrl={m.avatar_url} />
                ))}
              </ol>
            </li>
          ))}
        </ol>
        {item.can_rate ? <CaseRating key={`rate-${item.id}`} item={item} onChanged={onChanged} /> : null}
        <div ref={endRef} />
      </div>

      {canReply(item) ? (
        <form
          onSubmit={(e) => void send(e)}
          className="sticky bottom-0 z-10 border-t border-border/60 bg-card px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-5"
        >
          {error ? (
            <p role="alert" className="mb-2 rounded-xl bg-danger/10 px-3 py-2 text-xs font-semibold text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex items-end gap-2">
            <label
              className={cn(
                'flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border text-foreground transition hover:bg-card-muted focus-within:ring-2 focus-within:ring-orange-500',
                busy && 'pointer-events-none opacity-50',
              )}
            >
              <PaperclipIcon />
              <span className="sr-only">Add a photo</span>
              <input
                type="file"
                accept={PHOTO_TYPES.join(',')}
                className="sr-only"
                disabled={busy !== null}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  const client = authClient();
                  if (!file || !client) return;
                  setBusy('photo');
                  setError(null);
                  const result = await addCasePhoto(client, item, file);
                  if (result.ok) await onChanged();
                  else setError(result.error);
                  setBusy(null);
                }}
              />
            </label>
            <div className="min-w-0 flex-1">
              <label htmlFor={`reply-${item.id}`} className="sr-only">
                Write a reply
              </label>
              <textarea
                id={`reply-${item.id}`}
                ref={areaRef}
                rows={1}
                maxLength={2000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder={busy === 'photo' ? 'Uploading your photo…' : 'Write a reply'}
                className="max-h-36 min-h-11 w-full resize-none rounded-[1.375rem] border border-border bg-card-muted px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
            </div>
            <Button type="submit" aria-label="Send reply" className="size-11 shrink-0 !rounded-full !p-0" loading={busy === 'reply'} disabled={body.trim().length < 2}>
              <SendIcon />
            </Button>
          </div>
          <p className="mt-1.5 hidden px-1 text-[11px] text-muted-foreground lg:block">
            Ctrl+Enter to send. Photos are seen only by you and AskAlert. Phone numbers and links are hidden from the other side.
          </p>
        </form>
      ) : canReopen(item, now) ? (
        <ReopenCase item={item} onChanged={onChanged} />
      ) : (
        <p className="border-t border-border/60 bg-card-muted px-5 py-4 text-center text-sm text-muted-foreground">
          {item.status === 'open' || item.status === 'under_review' ? 'AskAlert is reading everything both sides sent.' : `This case is ${item.kind === 'claim' && item.status !== 'closed' ? 'decided' : 'closed'}. Need more help? Start a new one.`}
        </p>
      )}
    </section>
  );
}
