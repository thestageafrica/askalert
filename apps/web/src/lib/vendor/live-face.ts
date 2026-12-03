/**
 * Live face capture rules. A short challenge (blink or turn your head) on a live camera.
 * This is a motion check on the device. It makes a printed photo or a pasted file hard to use.
 * It is not a face match. A person decides at review. Nothing here is sent anywhere.
 */

export const FACE_CHALLENGES = ['blink', 'turn_left', 'turn_right'] as const;
export type FaceChallenge = (typeof FACE_CHALLENGES)[number];

export function pickChallenge(random: () => number = Math.random): FaceChallenge {
  const index = Math.min(FACE_CHALLENGES.length - 1, Math.floor(random() * FACE_CHALLENGES.length));
  return FACE_CHALLENGES[index]!;
}

export function challengeInstruction(challenge: FaceChallenge): string {
  switch (challenge) {
    case 'blink':
      return 'Blink slowly two times.';
    case 'turn_left':
      return 'Slowly turn your head to the left, then look straight.';
    case 'turn_right':
      return 'Slowly turn your head to the right, then look straight.';
  }
}

/** Camera names used by software that feeds a recording or a picture instead of a real camera. */
const VIRTUAL_CAMERA_PATTERN =
  /obs|virtual|manycam|snap camera|droidcam|iriun|xsplit|e2esoft|camo|ndi|mmhmm|epoccam|vcam|screen capture|fake/i;

export type TrackFacts = {
  kind: string;
  readyState: string;
  enabled: boolean;
  label: string;
};

export type LiveTrackCheck = { ok: true } | { ok: false; reason: string };

/** Reject a stream that is not a live camera. */
export function checkLiveTrack(track: TrackFacts | null): LiveTrackCheck {
  if (!track || track.kind !== 'video') {
    return { ok: false, reason: 'We could not find a camera. Check that it is plugged in.' };
  }
  if (track.readyState !== 'live' || !track.enabled) {
    return { ok: false, reason: 'The camera is not running. Close other apps that use it and try again.' };
  }
  if (VIRTUAL_CAMERA_PATTERN.test(track.label)) {
    return { ok: false, reason: 'Use your phone or laptop camera. A virtual camera cannot be used.' };
  }
  return { ok: true };
}

/** Turn RGBA pixels into one brightness number per pixel. */
export function toLuma(rgba: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    out.push(0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!);
  }
  return out;
}

/** Average brightness change between two small frames, from 0 to 255. */
export function frameDifference(a: readonly number[], b: readonly number[]): number {
  const length = Math.min(a.length, b.length);
  if (length === 0) {
    return 0;
  }
  let total = 0;
  for (let i = 0; i < length; i += 1) {
    total += Math.abs(a[i]! - b[i]!);
  }
  return total / length;
}

/** Brightness change that counts as the person moving. */
export const MOTION_THRESHOLD = 4;
/** Brightness change that counts as holding still. */
export const STILL_THRESHOLD = 2;
/** How many moving samples show a real challenge. */
export const MOTION_SAMPLES_NEEDED = 3;
/** How many still samples come before the photo is taken, so it is not blurred. */
export const STILL_SAMPLES_NEEDED = 3;
/** How long the vendor has to answer the challenge. */
export const CHALLENGE_TIMEOUT_MS = 9000;
export const SAMPLE_INTERVAL_MS = 150;

/** The challenge is met after enough movement, followed by a moment of stillness. */
export function challengeReady(diffs: readonly number[]): boolean {
  const moving = diffs.filter((value) => value >= MOTION_THRESHOLD).length;
  if (moving < MOTION_SAMPLES_NEEDED || diffs.length < STILL_SAMPLES_NEEDED) {
    return false;
  }
  return diffs.slice(-STILL_SAMPLES_NEEDED).every((value) => value < STILL_THRESHOLD);
}

export const CHALLENGE_FAILED_TEXT =
  'We did not see you move. Sit in good light, look at the screen and try again.';
