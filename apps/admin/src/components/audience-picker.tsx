'use client';

import { Select } from '@askalert/ui';
import { TIMES, WHO, timeRule, type Audience, type AudienceOptions, type Person, type TimeRule, type Who } from '../lib/audience';
import { PeoplePicker } from './people-picker';

export function AudiencePicker({ value, onChange, options, people, onPeople, who = Object.keys(WHO) as Who[] }: {
  value: Audience; onChange: (next: Audience) => void; options: AudienceOptions; people: Person[]; onPeople: (next: Person[]) => void; who?: Who[];
}) {
  const set = (more: Partial<Audience>) => onChange(Object.fromEntries(Object.entries({ ...value, ...more }).filter(([, v]) => v !== undefined && v !== '')) as Audience);
  const list = (all: AudienceOptions['areas']) => [{ value: '', label: 'Any' }, ...all.map((x) => ({ value: x.slug, label: x.name }))];
  const time = timeRule(value);
  return (
    <div className="space-y-3">
      <Select label="Who" value={value.who} options={who.map((key) => ({ value: key, label: WHO[key] }))} onChange={(event) => onChange(event.target.value === 'people' ? { who: 'people', people: people.map((p) => p.id) } : { ...value, people: undefined, who: event.target.value as Who })} />
      {value.who === 'people' ? <PeoplePicker label="People" people={people} onChange={(next) => { onPeople(next); onChange({ who: 'people', people: next.map((p) => p.id) }); }} /> : value.who === 'staff' ? null : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label="Area" value={value.area ?? ''} options={list(options.areas)} onChange={(event) => set({ area: event.target.value })} />
          <Select label="Category" value={value.category ?? ''} options={list(options.categories)} onChange={(event) => set({ category: event.target.value })} />
          <Select label="Plan" value={value.plan ?? ''} options={list(options.plans)} onChange={(event) => set({ plan: event.target.value })} />
          <Select label="When they were here" value={time} options={(Object.keys(TIMES) as TimeRule[]).map((key) => ({ value: key, label: TIMES[key] }))}
            onChange={(event) => set({ joined_days: undefined, active_days: undefined, inactive_days: undefined, ...(event.target.value ? { [event.target.value]: event.target.value === 'joined_days' ? 7 : 30 } : {}) })} />
        </div>
      )}
    </div>
  );
}
