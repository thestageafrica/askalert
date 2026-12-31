'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@askalert/ui';
import { MIC_WORDS, askForMicrophone, clock, levelBars } from '../../lib/app/microphone';
import { recordingType, voiceToWords } from '../../lib/app/request-media';

export type VoiceState = { at: 'ready' } | { at: 'asking' } | { at: 'recording'; seconds: number } | { at: 'writing' } | { at: 'done' } | { at: 'failed'; error: string };

const BARS = 7;
const LONGEST_SECONDS = 60;

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

/** Bars that follow the voice. Someone who asked for less motion sees them still. */
function Levels({ stream }: { stream: MediaStream | null }) {
  const [bars, setBars] = useState<number[]>(() => Array<number>(BARS).fill(0.2));
  useEffect(() => {
    if (!stream || typeof AudioContext === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const audio = new AudioContext();
    const ear = audio.createAnalyser();
    ear.fftSize = 256;
    audio.createMediaStreamSource(stream).connect(ear);
    const samples = new Uint8Array(ear.fftSize);
    const timer = window.setInterval(() => {
      ear.getByteTimeDomainData(samples);
      setBars(levelBars(samples, BARS));
    }, 100);
    return () => {
      window.clearInterval(timer);
      void audio.close();
    };
  }, [stream]);
  return (
    <span className="flex h-6 items-center gap-1" aria-hidden>
      {bars.map((bar, i) => <span key={i} className="w-1 rounded-full bg-orange-500" style={{ height: `${Math.max(16, bar * 100)}%` }} />)}
    </span>
  );
}

export function VoiceControlView({ state, longest, stream = null, onStart, onStop, onCancel }: {
  state: VoiceState; longest: number; stream?: MediaStream | null; onStart: () => void; onStop: () => void; onCancel: () => void;
}) {
  return (
    <div className="space-y-2">
      {state.at === 'recording' ? (
        <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center gap-3">
            <span className="size-3 shrink-0 rounded-full bg-danger motion-safe:animate-pulse" aria-hidden />
            <p className="text-sm font-bold text-foreground" role="status">Listening</p>
            <Levels stream={stream} />
            <span className="ml-auto text-sm font-semibold tabular-nums text-muted-foreground" aria-hidden>{clock(state.seconds)} / {clock(longest)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="secondary" className="min-h-11" onClick={onCancel}>Cancel</Button>
            <Button type="button" className="min-h-11" onClick={onStop}>Stop</Button>
          </div>
        </div>
      ) : state.at === 'writing' ? (
        <p role="status" className="flex min-h-11 items-center gap-3 rounded-2xl border border-border bg-card px-4 text-sm font-bold text-foreground">
          <span className="size-4 shrink-0 rounded-full border-2 border-border border-t-orange-500 motion-safe:animate-spin" aria-hidden />
          Turning your voice into words…
        </p>
      ) : (
        <>
          {state.at === 'done' ? <p role="status" className="text-sm font-semibold text-foreground">Your words are in the box. Read them and change anything that is wrong.</p> : null}
          {state.at === 'failed' ? <p role="alert" className="text-sm font-medium text-danger">{state.error}</p> : null}
          <Button type="button" variant="secondary" className="min-h-11 w-full gap-2 sm:w-auto" disabled={state.at === 'asking'} onClick={onStart}>
            <MicIcon />
            {state.at === 'asking' ? 'Waiting for the microphone' : state.at === 'ready' ? 'Say it instead' : 'Try again'}
          </Button>
        </>
      )}
      <p className="text-xs text-muted-foreground">We turn your voice into words for you to check. Vendors read the words. The recording is deleted.</p>
    </div>
  );
}

/**
 * Speak instead of typing. The words come back for the buyer to correct; the recording is not kept and vendors never hear it.
 * `again` is true when the buyer tried again after words came back: the new words take the place of the last ones.
 */
export function VoiceToWords({ maxSeconds, onWords }: { maxSeconds: number; onWords: (words: string, again: boolean) => void }) {
  const longest = Math.min(maxSeconds, LONGEST_SECONDS);
  const [state, setState] = useState<VoiceState>({ at: 'ready' });
  const [stream, setStream] = useState<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const live = useRef(true);
  const dropped = useRef(false);
  const heard = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      const now = recorder.current;
      recorder.current = null;
      now?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const recording = state.at === 'recording';
  useEffect(() => {
    if (!recording) return;
    const from = Date.now();
    const timer = window.setInterval(() => {
      const seconds = Math.min(longest, Math.floor((Date.now() - from) / 1000));
      if (seconds >= longest && recorder.current?.state === 'recording') recorder.current.stop();
      else setState((now) => (now.at === 'recording' ? { at: 'recording', seconds } : now));
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording, longest]);

  const start = async () => {
    setState({ at: 'asking' });
    const type = typeof MediaRecorder === 'undefined' ? null : recordingType((mime) => MediaRecorder.isTypeSupported(mime));
    const got = await askForMicrophone(type !== null);
    if ('problem' in got || !type) {
      if (live.current) setState({ at: 'failed', error: MIC_WORDS['problem' in got ? got.problem : 'unsupported'] });
      return;
    }
    const release = () => got.stream.getTracks().forEach((track) => track.stop());
    if (!live.current) return release();
    const parts: Blob[] = [];
    try {
      const next = new MediaRecorder(got.stream, { mimeType: type.recorder, audioBitsPerSecond: 32_000 });
      next.ondataavailable = (event) => void parts.push(event.data);
      next.onstop = () => {
        release();
        // Left the step, or cancelled, while recording: nothing is sent.
        if (!live.current) return;
        setStream(null);
        if (dropped.current) return setState({ at: 'ready' });
        setState({ at: 'writing' });
        void voiceToWords(new Blob(parts, { type: type.mime }), type.mime).then((res) => {
          if (!live.current) return;
          if (!res.ok) return setState({ at: 'failed', error: res.error });
          onWords(res.data, heard.current);
          heard.current = true;
          setState({ at: 'done' });
        });
      };
      dropped.current = false;
      recorder.current = next;
      next.start();
    } catch {
      release();
      return setState({ at: 'failed', error: MIC_WORDS.unsupported });
    }
    setStream(got.stream);
    setState({ at: 'recording', seconds: 0 });
  };
  const stop = (drop: boolean) => {
    dropped.current = drop;
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  return <VoiceControlView state={state} longest={longest} stream={stream} onStart={() => void start()} onStop={() => stop(false)} onCancel={() => stop(true)} />;
}
