import { describe, expect, it } from 'vitest';
import { assistMediaReader } from './assist-media';

const reader = { read: async () => ({ summary: 'x' }) };
const on = { assistReadsImages: true, assistReadsVoice: true, consentGiven: true };

describe('assistant reading of photos and voice notes', () => {
  it('has no reader, even with the switches on', () => {
    expect(assistMediaReader('image', on)).toBeNull();
    expect(assistMediaReader('voice', on)).toBeNull();
  });
  it('would need its own switch and the consent of the person', () => {
    expect(assistMediaReader('image', { ...on, assistReadsImages: false }, reader)).toBeNull();
    expect(assistMediaReader('voice', { ...on, assistReadsVoice: false }, reader)).toBeNull();
    expect(assistMediaReader('image', { ...on, consentGiven: false }, reader)).toBeNull();
    expect(assistMediaReader('voice', on, reader)).toBe(reader);
  });
});
