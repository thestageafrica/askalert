'use client';

import { Button } from '@askalert/ui';
import { useEffect, useId, useState } from 'react';
import { ask } from '../lib/announcements';
import { peopleSchema, type Person } from '../lib/audience';
import { adminBrowserClient } from '../lib/supabase-browser';

/** Chips with a search box. Several IDs can be pasted at once, one on each line or with commas. */
export function PeoplePicker({ label, people, onChange, max = 500 }: { label: string; people: Person[]; onChange: (next: Person[]) => void; max?: number }) {
  const id = useId();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Person[] | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const codes = text.split(/[\s,;]+/).filter(Boolean);
  const pasted = codes.length > 1 && codes.every((c) => /\d|-/.test(c));
  useEffect(() => {
    if (pasted || text.trim().length < 3) { setFound(null); return; }
    let live = true;
    const timer = window.setTimeout(async () => {
      const reply = await ask(adminBrowserClient(), 'admin_pick_people', { p_query: text.trim() }, peopleSchema);
      if (!live) return;
      setFound('data' in reply ? reply.data.people : []);
      setSaid('problem' in reply ? reply.problem : null);
    }, 400);
    return () => { live = false; window.clearTimeout(timer); };
  }, [text, pasted]);
  const add = (more: Person[]) => onChange([...people, ...more.filter((p) => !people.some((x) => x.id === p.id))].slice(0, max));
  const addPasted = async () => {
    const reply = await ask(adminBrowserClient(), 'admin_pick_people', { p_query: '', p_codes: codes }, peopleSchema);
    if ('problem' in reply) { setSaid(reply.problem); return; }
    add(reply.data.people);
    setSaid(reply.data.missing.length > 0 ? `Not found: ${reply.data.missing.join(', ')}` : null);
    setText('');
  };
  return (
    <div className="space-y-2 text-sm">
      <label htmlFor={id} className="block font-medium text-foreground">{label}</label>
      <div className="flex min-h-12 flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-2 focus-within:ring-2 focus-within:ring-orange-500 dark:bg-navy-900">
        {people.map((p) => (
          <span key={p.id} className="inline-flex max-w-full items-center rounded-full bg-surface-subtle pl-3 text-foreground">
            <span className="truncate">{p.name}{p.code ? ` · ${p.code}` : ''}</span>
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onChange(people.filter((x) => x.id !== p.id))} className="flex size-11 shrink-0 items-center justify-center text-lg text-muted-foreground">×</button>
          </span>
        ))}
        <input id={id} value={text} onChange={(event) => setText(event.target.value)} placeholder="Add people" autoComplete="off" className="min-h-11 min-w-32 flex-1 bg-transparent px-1 text-base text-foreground outline-none placeholder:text-muted-foreground" />
      </div>
      <p className="text-xs text-muted-foreground">Name, ID, email or the last 4 digits of a phone. Or paste a list of IDs.</p>
      {pasted ? <Button variant="secondary" onClick={() => void addPasted()}>Add {codes.length} IDs</Button> : null}
      {found ? (
        <ul className="overflow-hidden rounded-xl border border-border bg-card">
          {found.length === 0 ? <li className="p-3 text-muted-foreground">Nobody found.</li> : found.map((p) => (
            <li key={p.id}><button type="button" onClick={() => { add([p]); setText(''); }} className="flex min-h-11 w-full flex-wrap items-center gap-x-2 px-3 py-2 text-left hover:bg-surface-subtle"><b>{p.name}</b><span className="text-xs text-muted-foreground">{p.code} {p.email}</span></button></li>
          ))}
        </ul>
      ) : null}
      {said ? <p role="alert" className="break-words text-danger">{said}</p> : null}
    </div>
  );
}
