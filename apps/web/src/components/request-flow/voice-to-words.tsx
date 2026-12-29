'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@askalert/ui';
import { recordingType, voiceToWords } from '../../lib/app/request-media';

type State = { at: 'ready' } | { at: 'recording'; seconds: number } | { at: 'writing' } | { at: 'failed'; error: string };

/** Speak instead of typing. The words come back for the buyer to correct; the recording is not kept and vendors never hear it. */
export function VoiceToWords({ maxSeconds, onWords }: { maxSeconds: number; onWords: (words: string) => void }) {
  const [state, setState] = useState<State>({ at: 'ready' });
  const recorder = useRef<MediaRecorder | null>(null);
  const live = useRef(true);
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
      const seconds = Math.floor((Date.now() - from) / 1000);
      setState({ at: 'recording', seconds });
      if (seconds >= maxSeconds && recorder.current?.state === 'recording') recorder.current.stop();
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording, maxSeconds]);

  const start = async () => {
    const type = typeof MediaRecorder === 'undefined' ? null : recordingType((mime) => MediaRecorder.isTypeSupported(mime));
    if (!type || !navigator.mediaDevices) {
      setState({ at: 'failed', error: 'This phone or browser cannot record here. Please type it instead.' });
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setState({ at: 'failed', error: 'We could not use the microphone. Allow it in your browser settings, or type it instead.' });
      return;
    }
    if (!live.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const parts: Blob[] = [];
    const next = new MediaRecorder(stream, { mimeType: type.recorder, audioBitsPerSecond: 32_000 });
    next.ondataavailable = (event) => void parts.push(event.data);
    next.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      // Left the step while recording: nothing is sent.
      if (!live.current) return;
      setState({ at: 'writing' });
      void voiceToWords(new Blob(parts, { type: type.mime }), type.mime).then((res) => {
        if (!live.current) return;
        if (res.ok) {
          onWords(res.data);
          setState({ at: 'ready' });
        } else setState({ at: 'failed', error: res.error });
      });
    };
    recorder.current = next;
    next.start();
    setState({ at: 'recording', seconds: 0 });
  };

  return (
    <div className="space-y-2">
      {state.at === 'recording' ? (
        <div className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-orange-500/40 bg-orange-500/10 px-4 py-2">
          <p className="flex items-center gap-2 text-sm font-bold text-foreground" role="status">
            <span className="size-3 rounded-full bg-danger motion-safe:animate-pulse" aria-hidden />
            Listening
          </p>
          <span className="text-sm tabular-nums text-muted-foreground" aria-hidden>{state.seconds} of {maxSeconds} s</span>
          <Button type="button" className="min-h-11" onClick={() => recorder.current?.stop()}>Done</Button>
        </div>
      ) : (
        <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" loading={state.at === 'writing'} disabled={state.at === 'writing'} onClick={() => void start()}>
          {state.at === 'writing' ? 'Writing down what you said' : 'Say it instead'}
        </Button>
      )}
      {state.at === 'failed' ? <p role="alert" className="text-sm font-medium text-danger">{state.error}</p> : null}
      <p className="text-xs text-muted-foreground">We turn your voice into words for you to check. Vendors read the words. The recording is deleted.</p>
    </div>
  );
}
