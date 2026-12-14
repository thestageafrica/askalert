'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@askalert/ui';
import { LIVE_FACE_PRIVACY } from '../../lib/vendor/document-copy';
import {
  CHALLENGE_FAILED_TEXT,
  CHALLENGE_TIMEOUT_MS,
  SAMPLE_INTERVAL_MS,
  challengeInstruction,
  challengeReady,
  checkLiveTrack,
  frameDifference,
  pickChallenge,
  toLuma,
  type FaceChallenge,
} from '../../lib/vendor/live-face';

type Phase = 'idle' | 'starting' | 'challenge' | 'saving';

type Props = {
  /** Called with the captured photo and the challenge that was answered. */
  onCaptured: (
    file: File,
    challenge: FaceChallenge,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  done: boolean;
  disabled?: boolean;
  /** What the photo is used for, when it is not for vendor sign-up. */
  privacyText?: string;
};

const SAMPLE_WIDTH = 32;
const SAMPLE_HEIGHT = 24;
const CAPTURE_MAX_WIDTH = 720;

function cameraErrorText(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'We could not find a camera on this device.';
  }
  return 'We could not open the camera. Close other apps that use it and try again.';
}

/**
 * Camera-only face capture. There is no file picker here, so a saved photo cannot be used.
 * The vendor answers a short challenge. We look for real movement, then take the photo.
 */
export function LiveFaceCapture({ onCaptured, done, disabled = false, privacyText = LIVE_FACE_PRIVACY }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [challenge, setChallenge] = useState<FaceChallenge | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const fail = useCallback(
    (message: string) => {
      stopCamera();
      setPhase('idle');
      setChallenge(null);
      setError(message);
    },
    [stopCamera],
  );

  const capture = useCallback(
    async (answered: FaceChallenge) => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) {
        fail('The camera stopped. Try again.');
        return;
      }
      const scale = Math.min(1, CAPTURE_MAX_WIDTH / video.videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        fail('We could not take the photo. Try again.');
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.85),
      );
      stopCamera();
      if (!blob) {
        fail('We could not take the photo. Try again.');
        return;
      }
      setPhase('saving');
      const file = new File([blob], 'live-face.jpg', { type: 'image/jpeg' });
      const result = await onCaptured(file, answered);
      setPhase('idle');
      setChallenge(null);
      if (!result.ok) {
        setError(result.error);
      }
    },
    [fail, onCaptured, stopCamera],
  );

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open the camera. Use a recent Chrome, Safari or Firefox.');
      return;
    }
    setPhase('starting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (cause) {
      setPhase('idle');
      setError(cameraErrorText(cause));
      return;
    }
    streamRef.current = stream;

    const track = stream.getVideoTracks()[0] ?? null;
    const verdict = checkLiveTrack(
      track
        ? {
            kind: track.kind,
            readyState: track.readyState,
            enabled: track.enabled,
            label: track.label,
          }
        : null,
    );
    if (!verdict.ok) {
      fail(verdict.reason);
      return;
    }

    const video = videoRef.current;
    if (!video) {
      fail('We could not show the camera. Try again.');
      return;
    }
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      fail('We could not show the camera. Try again.');
      return;
    }

    const picked = pickChallenge();
    setChallenge(picked);
    setPhase('challenge');

    const sampler = document.createElement('canvas');
    sampler.width = SAMPLE_WIDTH;
    sampler.height = SAMPLE_HEIGHT;
    const ctx = sampler.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      fail('We could not read the camera. Try again.');
      return;
    }

    const diffs: number[] = [];
    let previous: number[] | null = null;
    const startedAt = Date.now();
    timerRef.current = window.setInterval(() => {
      if (track?.readyState !== 'live') {
        fail('The camera stopped. Try again.');
        return;
      }
      ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      const luma = toLuma(ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data);
      if (previous) {
        diffs.push(frameDifference(previous, luma));
        if (challengeReady(diffs)) {
          if (timerRef.current !== null) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
          }
          void capture(picked);
          return;
        }
      }
      previous = luma;
      if (Date.now() - startedAt > CHALLENGE_TIMEOUT_MS) {
        fail(CHALLENGE_FAILED_TEXT);
      }
    }, SAMPLE_INTERVAL_MS);
  }, [capture, fail]);

  const cameraOn = phase === 'starting' || phase === 'challenge';

  return (
    <div className="mt-3 space-y-3">
      <p className="text-xs text-muted-foreground">{privacyText}</p>
      <div
        className={
          cameraOn
            ? 'overflow-hidden rounded-2xl border border-border bg-card-muted'
            : 'sr-only'
        }
      >
        <video
          ref={videoRef}
          className="aspect-[4/3] w-full -scale-x-100 object-cover"
          playsInline
          muted
          aria-label="Your camera"
        />
      </div>
      {phase === 'challenge' && challenge ? (
        <p
          className="rounded-2xl border border-orange-500/40 bg-orange-500/10 px-3 py-3 text-sm font-bold text-navy-950"
          role="status"
          aria-live="polite"
        >
          {challengeInstruction(challenge)}
        </p>
      ) : null}
      {phase === 'saving' ? (
        <p className="text-sm text-muted-foreground" role="status">
          Saving your photo…
        </p>
      ) : null}
      {error ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {cameraOn ? (
        <Button
          variant="ghost"
          className="min-h-11"
          onClick={() => {
            stopCamera();
            setPhase('idle');
            setChallenge(null);
          }}
        >
          Cancel
        </Button>
      ) : (
        <Button
          className="min-h-11"
          disabled={disabled || phase === 'saving'}
          onClick={() => void start()}
        >
          {done ? 'Take a new live photo' : 'Open camera'}
        </Button>
      )}
    </div>
  );
}
