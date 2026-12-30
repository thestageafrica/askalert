'use client';

/**
 * "Find my business on Google" at vendor sign-up. The vendor picks a listing and still types every detail: only the listing's id is kept,
 * by the server. One session per visit to this step; a new one starts after a pick, because Google ends the session there.
 */
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Input } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { useFeatureSwitches } from '../../lib/app/feature-switches';
import { GoogleMapsMark } from './google-maps-mark';

const found = z.object({ ok: z.literal(true), places: z.array(z.object({ id: z.string(), name: z.string(), where: z.string() })) });
type Found = z.infer<typeof found>['places'];
const WAIT_MS = 600;

async function ask(body: Record<string, unknown>): Promise<unknown> {
  const client = authClient();
  if (!client) return null;
  const { data } = await client.functions.invoke('places', { body }).catch(() => ({ data: null }));
  return data;
}

export function FindBusiness() {
  const on = useFeatureSwitches()?.places_autocomplete_enabled === true;
  return on ? <SearchBox /> : null;
}

function SearchBox() {
  const session = useRef(crypto.randomUUID());
  const [words, setWords] = useState('');
  const [places, setPlaces] = useState<Found>([]);
  const [picked, setPicked] = useState(false);
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    const text = words.trim();
    if (text.length < 3 || stopped) {
      setPlaces([]);
      return;
    }
    let live = true;
    // One request after the person stops typing, not one for each letter.
    const timer = window.setTimeout(() => {
      void ask({ action: 'suggest', text, session: session.current }).then((data) => {
        if (!live) return;
        const parsed = found.safeParse(data);
        setPlaces(parsed.success ? parsed.data.places : []);
        setStopped(!parsed.success);
      });
    }, WAIT_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [words, stopped]);
  const pick = (id: string) => {
    void ask({ action: 'pick', place: id, session: session.current });
    session.current = crypto.randomUUID();
    setPicked(true);
    setWords('');
    setPlaces([]);
  };
  if (stopped) return <p role="status" className="rounded-2xl border border-border p-4 text-sm text-muted-foreground">Search is not available now. Type your details below.</p>;
  return (
    <div className="space-y-3 rounded-2xl border border-border p-4">
      <Input label="Find my business on Google" value={words} maxLength={100} autoComplete="off" onChange={(event) => { setWords(event.target.value); setPicked(false); }}
        hint="Not required. We send what you type here to Google to search for you." />
      {places.length > 0 ? (
        <ul aria-label="Businesses found" className="divide-y divide-border">
          {places.map((place) => (
            <li key={place.id}>
              <button type="button" onClick={() => pick(place.id)} className="min-h-11 w-full py-2 text-left text-sm hover:bg-card-muted">
                <span className="block font-bold text-foreground">{place.name}</span>
                <span className="text-muted-foreground">{place.where}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p role="status" className="text-sm font-semibold text-foreground">{picked ? 'Got it. Now type your business name and address below.' : ''}</p>
      <GoogleMapsMark />
    </div>
  );
}
