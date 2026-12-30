'use client';

import Link from 'next/link';
import { z } from 'zod';
import { formatWhen } from '../../lib/request-admin';
import { LoadingRows, Panel } from '../admin-ui';
import { useUrlFilter } from '../url-filters';
import { PartFailed, useHealthPart } from './health-part';

const undeliveredSchema = z.object({ waiting: z.number(), reasons: z.array(z.object({ reason: z.string(), count: z.number() })) });
export type Undelivered = z.infer<typeof undeliveredSchema>;
const rowsSchema = z.array(z.object({
  id: z.string(), at: z.string(), code: z.string().nullable(), why: z.string().nullable(), template: z.string().nullable(), tries: z.number(), thread_id: z.string().nullable(),
}));
export type UndeliveredRow = z.infer<typeof rowsSchema>[number];

/** Every reason the database can give, in plain words. */
export const UNDELIVERED_WORDS: Readonly<Record<string, string>> = {
  no_template: 'No template: the person last wrote more than 24 hours ago, and no approved template exists',
  window_closed: 'The person last wrote more than 24 hours ago',
  shadow_mode: 'Test setting: WhatsApp is not live',
  not_allowlisted: 'Test setting: the number is not on the pilot list',
  opted_out: 'The person sent STOP',
  quiet_hours_too_old: 'Kept for the morning, then too old to send',
  staff_takeover: 'Staff had taken over the chat, so the bot stayed quiet',
  chat_blocked: 'The person blocked the sender',
  number_unavailable: 'The number cannot be reached',
  allowance_used: 'The WhatsApp allowance is used up',
  send_failed: 'WhatsApp refused it or did not answer',
  other: 'Another reason',
};

const DAYS = 7;
const words = (reason: string) => UNDELIVERED_WORDS[reason] ?? UNDELIVERED_WORDS.other!;

export function UndeliveredList({ data, chosen, onChoose }: { data: Undelivered; chosen?: string; onChoose?: (reason: string) => void }) {
  return (
    <>
      {data.reasons.length === 0 ? (
        <p className="text-sm">Every WhatsApp message in the last {DAYS} days was sent.</p>
      ) : (
        <ul className="divide-y divide-border/70 text-sm">
          {data.reasons.map((row) => (
            <li key={row.reason}>
              <button type="button" aria-expanded={chosen === row.reason} onClick={() => onChoose?.(chosen === row.reason ? '' : row.reason)}
                className={`flex min-h-11 w-full items-center justify-between gap-4 py-2 text-left hover:underline ${chosen === row.reason ? 'font-bold' : ''}`}>
                <span>{words(row.reason)}</span>
                <span className="font-extrabold tabular-nums">{row.count.toLocaleString('en-NG')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.waiting > 0 ? <p className="mt-3 text-sm text-muted-foreground">Waiting for the morning: {data.waiting.toLocaleString('en-NG')}</p> : null}
    </>
  );
}

export function UndeliveredRows({ reason, rows }: { reason: string; rows: UndeliveredRow[] }) {
  if (rows.length === 0) return <p className="text-sm">None in the last {DAYS} days.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={row.id} className="rounded-xl border border-border/70 p-3 text-sm">
          <p className="font-bold">{row.why ?? words(reason)}</p>
          <p className="mt-1 text-muted-foreground">
            {formatWhen(row.at)}. {row.template ? `Template ${row.template}` : 'Normal message'}. {row.tries === 1 ? '1 try' : `${row.tries} tries`}.
          </p>
          <p className="mt-1 break-words text-xs text-muted-foreground">Message {row.id.slice(0, 8)}{row.code ? ` · ${row.code}` : ''}</p>
          {row.thread_id ? <Link href={`/whatsapp/?thread=${encodeURIComponent(row.thread_id)}`} className="inline-flex min-h-11 items-center font-bold text-orange-text underline">Open the chat</Link> : null}
        </li>
      ))}
    </ul>
  );
}

function FailedMessages({ reason }: { reason: string }) {
  const { data, code, reload } = useHealthPart(rowsSchema, 'admin_whatsapp_undelivered_rows', { p_reason: reason, p_days: DAYS });
  return (
    <section aria-label={words(reason)} className="mt-5 border-t border-border/70 pt-4">
      <h3 className="mb-3 font-extrabold">{words(reason)}</h3>
      {code ? <PartFailed code={code} onRetry={reload} /> : data ? <UndeliveredRows reason={reason} rows={data} /> : <LoadingRows label="Finding the messages" />}
    </section>
  );
}

export function UndeliveredWhatsApp() {
  const { data, code, reload } = useHealthPart(undeliveredSchema, 'admin_whatsapp_undelivered', { p_days: DAYS });
  const [reason, setReason] = useUrlFilter('reason');
  return (
    <Panel title="WhatsApp messages not delivered" description={`The last ${DAYS} days, counted by reason. Tap a reason to see its messages.`}>
      <p className="mb-3 text-sm text-muted-foreground">
        A message does not go when the person last wrote more than 24 hours ago, when the number is not on the pilot list, or when WhatsApp refuses it.
      </p>
      {code ? <PartFailed code={code} onRetry={reload} /> : null}
      {data ? <UndeliveredList data={data} chosen={reason} onChoose={setReason} /> : code ? null : <LoadingRows label="Counting" />}
      {reason ? <FailedMessages key={reason} reason={reason} /> : null}
    </Panel>
  );
}
