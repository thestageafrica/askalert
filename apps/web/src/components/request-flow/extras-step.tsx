'use client';

import { useEffect, useRef, useState } from 'react';
import { addWords, loadMediaOptions, type RequestMediaOptions } from '../../lib/app/request-media';
import { PhotoPicker, type PickedPhoto } from './photo-picker';
import { StepIntro } from './step-intro';
import { VoiceToWords } from './voice-to-words';

const LONGEST = 500;

/** Optional: photos, and anything else the vendor should know, typed or spoken. */
export function ExtrasStep({ askWords = true, words, photos, onWords, onPhotos }: {
  /** Off when the step before already asked for them. */
  askWords?: boolean;
  words: string;
  photos: readonly PickedPhoto[];
  onWords: (next: string) => void;
  onPhotos: (next: PickedPhoto[]) => void;
}) {
  const [options, setOptions] = useState<RequestMediaOptions | null>(null);
  useEffect(() => {
    let live = true;
    void loadMediaOptions().then((res) => {
      if (live && res.ok) setOptions(res.data);
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <ExtrasStepView askWords={askWords} words={words} photos={photos} options={options} onWords={onWords} onPhotos={onPhotos} />
  );
}

export function ExtrasStepView({ askWords = true, words, photos, options, onWords, onPhotos }: Parameters<typeof ExtrasStep>[0] & { options: RequestMediaOptions | null }) {
  // What the box held before the last voice note, and with it: Try again replaces those words only if nobody changed them since.
  const last = useRef({ before: '', after: '' });
  const said = (spoken: string, again: boolean) => {
    const before = again && words === last.current.after ? last.current.before : words;
    const after = addWords(before, spoken, LONGEST);
    last.current = { before, after };
    onWords(after);
  };
  return (
    <div className="space-y-5">
      <StepIntro title={askWords ? 'Want to show or tell us more?' : 'Want to add photos?'} body={askWords ? 'You can skip this. A photo or a few words often gets you a better price the first time.' : 'You can skip this. A photo often gets you a better price the first time.'} />
      {options ? <PhotoPicker photos={photos} max={options.photos} onChange={onPhotos} /> : <div className="h-24 rounded-2xl bg-card-muted motion-safe:animate-pulse" aria-label="Loading" />}
      {askWords ? <div>
        <label htmlFor="request-words" className="text-sm font-extrabold text-foreground">Anything vendors should know?</label>
        <textarea id="request-words" value={words} maxLength={LONGEST} onChange={(event) => onWords(event.target.value)}
          className="mt-2 min-h-28 w-full rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          placeholder="For example: second floor, no lift" />
      </div> : null}
      {askWords && options?.voice ? <VoiceToWords maxSeconds={options.voice_seconds} onWords={said} /> : null}
    </div>
  );
}
