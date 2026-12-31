'use client';

import { useState } from 'react';
import { Sheet } from '@askalert/ui';
import { loadMediaOptions } from '../../lib/app/request-media';
import { VoiceToWords } from '../request-flow/voice-to-words';

/** The microphone at the end of the home search. What was said lands in the search box. */
export function VoiceSearch({ onWords }: { onWords: (words: string) => void }) {
  const [open, setOpen] = useState(false);
  const [seconds, setSeconds] = useState<number | 'off' | null>(null);
  const start = () => {
    setOpen(true);
    // Asked for on the first tap, so the page itself opens without this call.
    if (typeof seconds !== 'number') void loadMediaOptions().then((res) => setSeconds(res.ok && res.data.voice ? res.data.voice_seconds : 'off'));
  };
  return (
    <>
      <button type="button" aria-label="Search by voice" aria-haspopup="dialog" onClick={start} className="absolute right-1.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-orange-500 text-navy-900 transition hover:bg-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-950">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
      </button>
      <Sheet open={open} onOpenChange={setOpen} title="Say what you need">
        {seconds === null ? <div className="h-24 rounded-2xl bg-card-muted motion-safe:animate-pulse" aria-busy="true" />
          : seconds === 'off' ? <p className="text-sm text-foreground">Voice is not available right now. Type what you need in the search box.</p>
            : <VoiceToWords maxSeconds={seconds} onWords={(words) => { onWords(words.replace(/[.!?\s]+$/, '')); setOpen(false); }} />}
      </Sheet>
    </>
  );
}
