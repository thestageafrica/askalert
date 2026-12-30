'use client';

import { useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { OUTCOMES, askPlaces, contactSchema, mapsLink, placesUsageSchema, searchSchema, type FoundPlace } from '../../lib/places';
import { ConfirmDialog, Notice, Panel } from '../admin-ui';
import { GoogleMapsMark } from '../google-maps-mark';
import { Loaded, supplyCall, usePlaces, useSupplyRead } from './parts';

/** Search Google for businesses. What it answers is on the screen only; "Add as prospect" keeps the place id and what the staff member types. */
export function PlacesResearch() {
  const usage = useSupplyRead(placesUsageSchema, 'admin_places_usage');
  return (
    <Panel title="Search Google" description="Look up businesses that could join. Nothing from Google is saved except its number for the place.">
      <Loaded data={usage}>{(u) => (u.switches.places_research_enabled ? <SearchBox /> : <Notice>This is switched off. You can still add people by hand in Prospects.</Notice>)}</Loaded>
    </Panel>
  );
}

function SearchBox() {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<FoundPlace[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const search = async () => {
    setBusy(true);
    const { data, error } = await askPlaces(searchSchema, { action: 'search', text: words });
    setBusy(false);
    setProblem(error);
    setFound(data?.places ?? null);
    setPhones({});
  };
  const showContact = async (id: string) => {
    const { data, error } = await askPlaces(contactSchema, { action: 'contact', place: id });
    setProblem(error);
    if (data) setPhones((now) => ({ ...now, [id]: data.phone ?? 'No phone on Google' }));
  };
  return (
    <div className="space-y-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void search(); }}>
        <div className="min-w-56 flex-1"><Input label="What and where" placeholder="AC repair in Lekki" value={words} maxLength={120} onChange={(event) => setWords(event.target.value)} /></div>
        <Button type="submit" loading={busy} disabled={words.trim().length < 3}>Search</Button>
      </form>
      {problem ? <Notice tone="warning">{problem}</Notice> : null}
      {found ? (
        <div className="space-y-3 rounded-2xl border border-border p-4">
          <GoogleMapsMark />
          {found.length === 0 ? <p className="text-sm">Google found nothing.</p> : null}
          <ul className="divide-y divide-border">
            {found.map((place) => (
              <li key={place.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="min-w-56 flex-1 text-sm">
                  <span className="block font-bold text-foreground">{place.name}</span>
                  <span className="text-muted-foreground">{place.where}</span>
                  {place.providers.length > 0 ? <span className="block text-xs text-muted-foreground">Listing by {place.providers.join(', ')}</span> : null}
                  {phones[place.id] ? <span className="block font-semibold text-foreground">{phones[place.id]}</span> : null}
                </span>
                <span className="flex flex-wrap gap-2">
                  {phones[place.id] ? null : <Button type="button" variant="secondary" onClick={() => void showContact(place.id)}>Show contact</Button>}
                  <Button variant="secondary" href={mapsLink(place.id)} target="_blank" rel="noopener noreferrer">Open in Google Maps</Button>
                  {saved.includes(place.id) ? <span className="self-center text-sm font-semibold">Added</span> : <Button type="button" onClick={() => setAdding(place.id)}>Add as prospect</Button>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {adding ? <AddPlace place={adding} onClose={() => setAdding(null)} onSaved={() => { setSaved((now) => [...now, adding]); setAdding(null); }} /> : null}
    </div>
  );
}

function AddPlace({ place, onClose, onSaved }: { place: string; onClose: () => void; onSaved: () => void }) {
  const places = usePlaces();
  const [f, setF] = useState({ note: '', outcome: 'not_called', category: '', area: '' });
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    const { error } = await supplyCall('admin_save_found_place', { p_place: place, p_note: f.note, p_outcome: f.outcome, p_category: f.category || null, p_area: f.area || null });
    if (error) setProblem(error);
    else onSaved();
  };
  const none = { value: '', label: 'Not set' };
  return (
    <ConfirmDialog open title="Add as prospect" confirmLabel="Add" onConfirm={() => void save()} onCancel={onClose}
      description="The name, address and phone from Google are not saved. When the business gives you its details, type them on its prospect page.">
      <div className="space-y-3">
        <Select label="What happened" value={f.outcome} onChange={(event) => setF({ ...f, outcome: event.target.value })} options={OUTCOMES} />
        <Select label="Category" value={f.category} onChange={(event) => setF({ ...f, category: event.target.value })} options={[none, ...places.categories]} />
        <Select label="Area" value={f.area} onChange={(event) => setF({ ...f, area: event.target.value })} options={[none, ...places.areas]} />
        <Input label="Your note" value={f.note} maxLength={1000} onChange={(event) => setF({ ...f, note: event.target.value })} />
        {problem ? <Notice tone="warning">{problem}</Notice> : null}
      </div>
    </ConfirmDialog>
  );
}
