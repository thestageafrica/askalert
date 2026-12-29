'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { clubError, uncollectedSchema, type ClubList } from '../lib/club';
import { formatNairaFromKobo } from '../lib/format-naira';
import { clubAdminCall } from './club-admin-shared';
import { Gate } from './gate';
import { Notice, Panel } from './admin-ui';

const DONE = {
  extend: 'More time given. The member was told the new date.',
  contact: 'Message sent to the member.',
  close: 'Case closed. The order stays paid and can still be collected.',
} as const;
type Action = keyof typeof DONE;
const day = (value: string) => new Date(value).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

/** One paid order nobody collected. Staff decide; nothing is charged, sold or thrown away here. */
export function UncollectedCase({ row, onClose, onDone }: { row: ClubList['rows'][number]; onClose: () => void; onDone: (words: string) => void }) {
  const [note, setNote] = useState('');
  const [days, setDays] = useState('7');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const found = uncollectedSchema.safeParse(row.uncollected);
  if (!found.success) return null;
  const c = found.data;

  const act = async (action: Action) => {
    if (note.trim().length < 5) return setError('Write a short note first.');
    const more = Number(days);
    if (action === 'extend' && !(Number.isInteger(more) && more >= 1 && more <= 90)) return setError('Use between 1 and 90 days.');
    setBusy(true);
    setError(null);
    const res = await clubAdminCall('admin_club_uncollected_act', { p_order: String(row.id), p_action: action, p_note: note.trim(), p_days: action === 'extend' ? more : null });
    setBusy(false);
    if (res.error) return setError(clubError(res.error));
    onDone(DONE[action]);
  };

  return (
    <Panel title="Not collected" description={`${String(row.product)}, order ${String(row.id)}`} actions={<Button type="button" variant="ghost" onClick={onClose}>Close</Button>}>
      <div className="space-y-4 text-sm">
        <p>The last day was {day(c.since)}, {c.days} {c.days === 1 ? 'day' : 'days'} ago. {c.contacts ? `Contacted ${c.contacts} ${c.contacts === 1 ? 'time' : 'times'}${c.contacted_at ? `, last on ${day(c.contacted_at)}` : ''}.` : 'Staff have not contacted the member.'}</p>
        {c.fee_minor ? <p>Storage at the daily rate would be {formatNairaFromKobo(c.fee_minor)}. The member has not been told and nothing is charged.</p> : null}
        {c.note ? <p>Last note: {c.note}</p> : null}
        {row.status === 'uncollected' ? (
          <Gate rpc="admin_club_uncollected_act">
            <div className="space-y-4">
              <Input label="Note (recorded, the member does not see it)" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
              <Input label="Extra days, if you give more time" inputMode="numeric" value={days} maxLength={2} onChange={(event) => setDays(event.target.value)} />
              {error ? <Notice tone="danger">{error}</Notice> : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" className="min-h-11" disabled={busy} onClick={() => void act('extend')}>Give more time</Button>
                <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => void act('contact')}>Contact the member</Button>
                <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => void act('close')}>Close the case</Button>
              </div>
              <p className="text-xs text-muted-foreground">The order stays paid whatever you choose. To return the money, use the refund on its payment.</p>
            </div>
          </Gate>
        ) : null}
      </div>
    </Panel>
  );
}
