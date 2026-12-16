import { describe, expect, it } from 'vitest';
import { statusLabel, toneForStatus } from './status-tone';

describe('toneForStatus', () => {
  it('uses one colour meaning for each kind of status', () => {
    expect(toneForStatus('paid')).toBe('success');
    expect(toneForStatus('pending_review')).toBe('warning');
    expect(toneForStatus('failed')).toBe('danger');
    expect(toneForStatus('processing')).toBe('accent');
    expect(toneForStatus('Pending Review')).toBe('warning');
  });

  it('treats unknown and empty words as neutral', () => {
    expect(toneForStatus('something_new')).toBe('neutral');
    expect(toneForStatus(null)).toBe('neutral');
  });
});

describe('statusLabel', () => {
  it('reads as a sentence', () => {
    expect(statusLabel('awaiting_user')).toBe('Awaiting user');
    expect(statusLabel(undefined)).toBe('—');
  });
});
