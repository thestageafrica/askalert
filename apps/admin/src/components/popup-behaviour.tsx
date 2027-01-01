'use client';

import { ANNOUNCEMENT_TYPES, Input, Select, type AnnouncementType } from '@askalert/ui';
import { useState } from 'react';
import { popupLine, popupType, type Draft } from '../lib/announcements';
import { lagosTime } from '../lib/audience';
import { Notice } from './admin-ui';

const GAPS = [[15, '15 minutes'], [60, '1 hour'], [360, '6 hours'], [1440, '1 day']] as const;

/** How the popup behaves, chosen before it is sent. */
export function PopupBehaviour({ draft, earlier, gapOk, onChange, onDates }: { draft: Draft; earlier: boolean; gapOk: boolean; onChange: (more: Partial<Draft>) => void; onDates: () => void }) {
  const gap = draft.pop_gap_minutes ?? 1440;
  const [custom, setCustom] = useState(!GAPS.some(([m]) => m === gap));
  const repeats = draft.pop_times !== null && draft.pop_times !== 1;
  const automatic = ANNOUNCEMENT_TYPES[popupType({ ...draft, pop_type: null })];
  return (
    <fieldset className="space-y-3 rounded-2xl border border-border/70 p-4">
      <legend className="px-1 text-base font-bold text-foreground">Popup behaviour</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Type (sets the icon)" value={draft.pop_type ?? ''} options={[{ value: '', label: `Automatic: ${automatic}` }, ...Object.entries(ANNOUNCEMENT_TYPES).map(([value, label]) => ({ value, label }))]} onChange={(event) => onChange({ pop_type: (event.target.value || null) as AnnouncementType | null })} />
        <Select label="Show at most" value={draft.pop_times === null ? 'earlier' : String(draft.pop_times)} options={[...(earlier ? [{ value: 'earlier', label: 'Once (the earlier rule)' }] : []), ...Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: i === 0 ? 'Once' : `${i + 1} times` })), { value: '0', label: 'Until they close it' }]} onChange={(event) => onChange(event.target.value === 'earlier' ? { pop_times: null, pop_gap_minutes: null } : { pop_times: Number(event.target.value), pop_gap_minutes: draft.pop_gap_minutes ?? 1440 })} />
        {repeats ? <Select label="At least this long apart" value={custom ? 'custom' : String(gap)} options={[...GAPS.map(([value, label]) => ({ value: String(value), label })), { value: 'custom', label: 'Another time' }]} onChange={(event) => { setCustom(event.target.value === 'custom'); if (event.target.value !== 'custom') onChange({ pop_gap_minutes: Number(event.target.value) }); }} /> : null}
        {repeats && custom ? <Input label="Minutes apart" type="number" min={15} max={43200} value={draft.pop_gap_minutes ?? ''} error={gapOk ? undefined : 'From 15 minutes to 43,200 (30 days).'} onChange={(event) => onChange({ pop_gap_minutes: event.target.value === '' ? 0 : Number(event.target.value) })} /> : null}
        {repeats && draft.link ? <Select label="Stop after they tap the button" value={draft.pop_stop ? 'yes' : 'no'} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} onChange={(event) => onChange({ pop_stop: event.target.value === 'yes' })} /> : null}
        <Select label="Show on" value={draft.pop_home ? 'home' : 'any'} options={[{ value: 'home', label: 'Home only' }, { value: 'any', label: 'Any page' }]} hint="Never while someone pays, chats or writes a request." onChange={(event) => onChange({ pop_home: event.target.value === 'home' })} />
        <Select label="When several are waiting" value={String(draft.pop_priority)} options={[{ value: '0', label: 'Normal' }, { value: '1', label: 'Before normal ones' }, { value: '2', label: 'First of all' }]} hint="Only one popup shows at a time." onChange={(event) => onChange({ pop_priority: Number(event.target.value) })} />
        <button type="button" onClick={onDates} className="min-h-14 self-end rounded-xl border border-border/70 bg-card px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"><span className="block text-xs text-muted-foreground">Starts · Ends</span><span className="block text-foreground">{draft.starts_at ? lagosTime(draft.starts_at) : 'Now'} · {draft.ends_at ? lagosTime(draft.ends_at) : 'In 7 days'}</span></button>
      </div>
      <div aria-live="polite"><Notice tone="info">{popupLine(draft)}</Notice></div>
    </fieldset>
  );
}
