import { describe, expect, it } from 'vitest';
import { DARK_LIMIT, tooDark, visitPhotoError } from './visit-photo';

describe('visit photo checks on the device', () => {
  it('rejects a dark or empty picture and accepts a lit one', () => {
    expect(tooDark([])).toBe(true);
    expect(tooDark(new Array(768).fill(DARK_LIMIT - 1))).toBe(true);
    expect(tooDark(new Array(768).fill(120))).toBe(false);
  });

  it('turns server codes into plain words', () => {
    expect(visitPhotoError('visit_photo_retake_limit')).toMatch(/retakes/);
    expect(visitPhotoError('something_unknown')).toBe('That did not go through. Please try again.');
  });
});
