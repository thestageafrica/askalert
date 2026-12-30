'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { actionWords, addVendorNote, loadVendorNotes, type VendorNotes } from '../../lib/vendor-desk';
import { formatWhen } from '../../lib/vendor-review';
import { ErrorState, LoadingRows, Panel, Timeline } from '../admin-ui';
import { Gate } from '../gate';
import { TextArea } from './text-area';

function useNotes(vendorId: string) {
  const [data, setData] = useState<VendorNotes | null | 'failed'>(null);
  const load = useCallback(async () => setData((await loadVendorNotes(vendorId)) ?? 'failed'), [vendorId]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, load };
}

/** Notes staff keep for each other. The vendor never sees them. */
export function NotesSection({ vendorId, onAdded }: { vendorId: string; onAdded: () => void }) {
  const { data, load } = useNotes(vendorId);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const add = async () => {
    setBusy(true);
    const ok = await addVendorNote(vendorId, text.trim());
    setBusy(false);
    setProblem(!ok);
    if (!ok) return;
    setText('');
    await load();
    onAdded();
  };
  return (
    <Panel id="vendor-notes" title="Internal notes" description="For staff only. The vendor never sees them. A note cannot be changed or removed later.">
      <div className="mb-5 space-y-3">
        <TextArea label="New note" hint="Do not write ID, bank or phone numbers here." value={text} maxLength={1000} disabled={busy} onChange={(e) => setText(e.target.value)} />
        <Gate rpc="admin_add_vendor_note"><Button type="button" className="min-h-11" disabled={busy || text.trim().length < 2} onClick={() => void add()}>Add note</Button></Gate>
        {problem ? <p role="alert" className="text-sm text-danger">The note was not saved. Try again.</p> : null}
      </div>
      {data === null ? <LoadingRows rows={2} /> : data === 'failed' ? <ErrorState message="The notes did not load." onRetry={() => void load()} />
        : data.notes.length === 0 ? <p className="text-sm text-muted-foreground">No notes yet.</p> : (
          <ul className="space-y-3">
            {data.notes.map((n) => (
              <li key={n.id} className="rounded-xl bg-card-muted/60 p-3">
                <p className="whitespace-pre-line break-words text-sm">{n.body}</p>
                <p className="mt-1 text-xs font-semibold text-muted-foreground">{n.by ?? 'Staff'} · {formatWhen(n.at)}</p>
              </li>
            ))}
          </ul>
        )}
    </Panel>
  );
}

/** What staff did to this profile, newest first. */
export function HistorySection({ vendorId }: { vendorId: string }) {
  const { data, load } = useNotes(vendorId);
  return (
    <Panel id="vendor-history" title="History" description="What staff and AskAlert did on this profile.">
      {data === null ? <LoadingRows rows={2} /> : data === 'failed' ? <ErrorState message="The history did not load." onRetry={() => void load()} />
        : <Timeline items={data.history.map((h, i) => ({ key: String(i), title: actionWords(h.action), meta: `${h.by ?? 'AskAlert'} · ${formatWhen(h.at)}` }))} empty="Nothing recorded yet." />}
    </Panel>
  );
}
