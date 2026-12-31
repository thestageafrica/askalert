'use client';

import { RecordPeople } from './record-code';
import { useCallback, useEffect, useState } from 'react';
import { Button, ImageViewer } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { REFUSE_REASONS, WAITING_FOR, mediaProblem, mediaQueueSchema, openOriginal, waitingAge, type MediaCheck } from '../lib/chat-photos';
import { can } from '../lib/permissions';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, PageHeader, Panel } from './admin-ui';
import { MediaThumb, OpenOriginal } from './support/admin-chat-photos';
import { WorkPhotoPreview } from './work-photo-preview';

const PLACE = {
  chat: { text: 'in a chat', bucket: 'chat-media' },
  request: { text: 'sent with a request', bucket: 'message-media' },
  portfolio: { text: 'for their work photos', bucket: 'vendor-portfolio' },
} as const;

type Decide = (item: MediaCheck, decision: 'approve' | 'refuse' | 'rescan', extra?: { reason?: string; transcript?: string }) => void;

/** Kept in the audit log with the staff member's ID. Looking at a photo that waits for a decision is the work itself, so nobody has to type why. */
const REASON = 'Checking a photo that waits for a decision';
const checking = (item: MediaCheck): string => `Being checked. ${WAITING_FOR[item.reason ?? ''] ?? 'Waiting for a check'}.`;

/** Approve and Reject under the open photo. */
export function ViewerDecision({ item, decide }: { item: MediaCheck; decide: Decide }) {
  const [reason, setReason] = useState('');
  return (
    <div className="mx-auto flex max-w-md flex-wrap items-end justify-center gap-2">
      <label className="w-full text-xs font-semibold">
        Reason to reject
        <select className="mt-1 block min-h-11 w-full rounded-xl border border-surface/30 bg-navy-900 px-3 text-sm font-normal text-surface" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">Choose a reason</option>
          {REFUSE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </label>
      <Button type="button" variant="secondary" className="min-h-11 flex-1" disabled={!reason} onClick={() => decide(item, 'refuse', { reason })}>Reject</Button>
      {item.status === 'review' ? <Button type="button" className="min-h-11 flex-1" onClick={() => decide(item, 'approve')}>Approve</Button>
        : <Button type="button" className="min-h-11 flex-1" onClick={() => decide(item, 'rescan')}>Check again</Button>}
    </div>
  );
}

export function MediaCheckRow({ item, editable, decide, onOpen }: { item: MediaCheck; editable: boolean; decide: Decide; onOpen?: () => void }) {
  const [reason, setReason] = useState('');
  const [transcript, setTranscript] = useState('');
  const what = item.kind === 'voice' ? 'Voice note' : 'Photo';
  return (
    <li className="flex flex-wrap gap-4 rounded-xl border border-border p-3">
      {item.place === 'portfolio' ? <WorkPhotoPreview id={item.id} thumb={item.thumb} onOpen={onOpen} /> : item.kind === 'image' && onOpen ? (
        <button type="button" onClick={onOpen} aria-label="Open the photo" className="h-fit rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
          {item.thumb ? <MediaThumb kind={item.kind} thumb={item.thumb} bucket={PLACE[item.place].bucket} /> : <span className="flex size-24 items-center justify-center rounded-xl border border-border bg-card-muted px-2 text-center text-xs font-bold text-orange-text">Tap to see the photo</span>}
        </button>
      ) : <MediaThumb kind={item.kind} thumb={item.thumb} bucket={PLACE[item.place].bucket} />}
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-semibold">
          {what} from a {item.from ?? 'user'}, {PLACE[item.place].text}
          {item.seconds ? `, ${item.seconds} seconds` : ''} <RecordPeople id={item.id} />
        </p>
        <p className="text-xs text-muted-foreground">
          {WAITING_FOR[item.reason ?? ''] ?? 'Waiting for a check'}. Waiting {waitingAge(item.at)}. Sent from {item.source === 'whatsapp' ? 'WhatsApp' : 'the app'}.
        </p>
        {item.place === 'portfolio' ? <p className="text-xs text-muted-foreground">Open the photo and look for phone numbers, emails, web addresses, account numbers and QR codes.</p> : item.kind === 'image' && onOpen ? null : <OpenOriginal id={item.id} kind={item.kind} />}
        {editable ? (
          <>
            {item.kind === 'voice' && item.status === 'review' ? (
              <label className="block text-sm font-semibold">
                What was said
                <textarea className="mt-1 min-h-20 w-full rounded-xl border border-border bg-card p-3 text-sm font-normal" maxLength={3500} value={transcript} onChange={(e) => setTranscript(e.target.value)} />
                <span className="text-xs font-normal text-muted-foreground">The other person reads this before payment. Contact details are hidden automatically.</span>
              </label>
            ) : null}
            <div className="flex flex-wrap items-end gap-2">
              {item.status === 'review' ? (
                <Button type="button" className="min-h-11" disabled={item.reason === 'no_transcript' && !transcript.trim()}
                  onClick={() => decide(item, 'approve', transcript.trim() ? { transcript: transcript.trim() } : {})}>Approve</Button>
              ) : null}
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => decide(item, 'rescan')}>Check again</Button>
              <label className="w-full min-w-0 text-sm font-semibold sm:w-auto">
                Reason to refuse
                <select className="mt-1 block min-h-11 w-full max-w-full rounded-xl border border-border bg-card px-3 font-normal" value={reason} onChange={(e) => setReason(e.target.value)}>
                  <option value="">Choose a reason</option>
                  {REFUSE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </label>
              <Button type="button" variant="secondary" className="min-h-11" disabled={!reason} onClick={() => decide(item, 'refuse', { reason })}>Refuse</Button>
            </div>
          </>
        ) : null}
      </div>
    </li>
  );
}

export function MediaChecksView() {
  const { role } = useAdminStore();
  const [items, setItems] = useState<MediaCheck[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_media_queue');
    const parsed = mediaQueueSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setNotice(res.error ? mediaProblem(res.error.message) : 'Could not read the list.');
    setItems(parsed.data);
  }, []);
  useEffect(() => {
    void load();
    // Photos added while this page is open appear by themselves.
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const decide: Decide = (item, decision, extra = {}) => {
    const client = adminBrowserClient();
    if (!client || busy) return;
    setBusy(true);
    void adminRpc(client, 'admin_media_decide', { p_id: item.id, p_decision: decision, p_reason: extra.reason ?? null, p_transcript: extra.transcript ?? null }).then(async ({ error }) => {
      setNotice(error ? mediaProblem(error.message)
        : decision === 'approve' ? item.place === 'portfolio' ? 'Approved. Buyers can see it now.' : 'Approved. The other person can see it now.' : decision === 'refuse' ? item.place === 'portfolio' ? 'Refused. The vendor sees the reason beside the photo.' : 'Refused. The sender has been told.' : 'Sent for another check.');
      await load();
      setBusy(false);
    });
  };

  const canDecide = can(role, 'admin_media_decide');
  const canOpen = can(role, 'admin_open_media_original');
  const photos = (items ?? []).filter((item) => item.kind === 'image');
  return (
    <div className="space-y-5">
      {open && photos.length > 0 ? (
        <ImageViewer startId={open} onClose={() => setOpen(null)}
          images={photos.map((item) => ({
            id: item.id, alt: 'Photo waiting for a check', status: checking(item),
            load: async () => {
              const found = await openOriginal(item.id, REASON);
              if ('url' in found) return found.url;
              setNotice(found.problem);
              return null;
            },
          }))}
          actions={canDecide ? (image) => {
            const item = photos.find((p) => p.id === image.id);
            return item && !busy ? <ViewerDecision key={item.id} item={item} decide={decide} /> : <p role="status" className="py-3 text-center text-sm">Saving</p>;
          } : undefined} />
      ) : null}
      <PageHeader title="Media being checked" description="Photos and voice notes that wait for a person before the other side, or buyers looking at work photos, can see them." />
      {notice ? <Notice>{notice}</Notice> : null}
      <Panel title={items ? `Waiting: ${items.length}` : 'Waiting'}>
        {items === null ? <LoadingRows /> : items.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting.</p> : (
          <ul className="space-y-3">
            {items.map((item) => <MediaCheckRow key={item.id} item={item} editable={canDecide && !busy} decide={decide} onOpen={canOpen && item.kind === 'image' ? () => setOpen(item.id) : undefined} />)}
          </ul>
        )}
      </Panel>
    </div>
  );
}
