import { describe, expect, it } from 'vitest';
import {
  FACE_CHALLENGES,
  MOTION_THRESHOLD,
  STILL_THRESHOLD,
  challengeInstruction,
  challengeReady,
  checkLiveTrack,
  frameDifference,
  pickChallenge,
  toLuma,
} from './live-face';

const LIVE = { kind: 'video', readyState: 'live', enabled: true, label: 'FaceTime HD Camera' };

describe('checkLiveTrack', () => {
  it('accepts a live camera', () => {
    expect(checkLiveTrack(LIVE)).toEqual({ ok: true });
  });

  it('rejects a missing stream', () => {
    expect(checkLiveTrack(null).ok).toBe(false);
  });

  it('rejects a stream that is not video', () => {
    expect(checkLiveTrack({ ...LIVE, kind: 'audio' }).ok).toBe(false);
  });

  it('rejects a camera that has stopped', () => {
    expect(checkLiveTrack({ ...LIVE, readyState: 'ended' }).ok).toBe(false);
    expect(checkLiveTrack({ ...LIVE, enabled: false }).ok).toBe(false);
  });

  it('rejects a virtual camera', () => {
    for (const label of ['OBS Virtual Camera', 'ManyCam Virtual Webcam', 'Snap Camera', 'DroidCam Source']) {
      const result = checkLiveTrack({ ...LIVE, label });
      expect(result.ok).toBe(false);
    }
  });
});

describe('challenge', () => {
  it('picks one of the three challenges', () => {
    expect(pickChallenge(() => 0)).toBe('blink');
    expect(pickChallenge(() => 0.5)).toBe('turn_left');
    expect(pickChallenge(() => 0.99)).toBe('turn_right');
    expect(pickChallenge(() => 1)).toBe('turn_right');
  });

  it('has a plain sentence for each', () => {
    for (const challenge of FACE_CHALLENGES) {
      expect(challengeInstruction(challenge).length).toBeGreaterThan(10);
    }
  });
});

describe('motion', () => {
  it('turns pixels into brightness', () => {
    expect(toLuma([255, 255, 255, 255, 0, 0, 0, 255])).toEqual([255, 0]);
  });

  it('measures the change between two frames', () => {
    expect(frameDifference([0, 0, 0, 0], [10, 10, 10, 10])).toBe(10);
    expect(frameDifference([5, 5], [5, 5])).toBe(0);
    expect(frameDifference([], [])).toBe(0);
  });

  it('is ready after movement followed by stillness', () => {
    const move = MOTION_THRESHOLD + 2;
    const still = STILL_THRESHOLD - 1;
    expect(challengeReady([still, move, move, move, still, still, still])).toBe(true);
  });

  it('is not ready while the person is still moving', () => {
    const move = MOTION_THRESHOLD + 2;
    expect(challengeReady([move, move, move, move])).toBe(false);
  });

  it('is not ready for a picture that never moves', () => {
    expect(challengeReady(new Array<number>(40).fill(0))).toBe(false);
  });

  it('is not ready with too little movement', () => {
    const move = MOTION_THRESHOLD + 2;
    expect(challengeReady([move, 0, 0, 0, 0])).toBe(false);
  });
});
