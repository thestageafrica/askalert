import { describe, expect, it } from 'vitest';
import {
  daysWaitingText,
  fileKindLabel,
  fileSizeText,
  fileStatusClass,
  formatWhen,
  identityCheckText,
  labelForSlug,
  statusChipClass,
} from './vendor-review';

describe('labelForSlug', () => {
  it('turns a slug into a short label', () => {
    expect(labelForSlug('victoria-island')).toBe('Victoria island');
    expect(labelForSlug('lekki')).toBe('Lekki');
    expect(labelForSlug('a_b')).toBe('A b');
  });

  it('never returns an empty label', () => {
    expect(labelForSlug('-')).toBe('-');
  });
});

describe('daysWaitingText', () => {
  it('says it in plain English', () => {
    expect(daysWaitingText(null)).toBeNull();
    expect(daysWaitingText(0)).toBe('Waiting since today');
    expect(daysWaitingText(1)).toBe('Waiting 1 day');
    expect(daysWaitingText(5)).toBe('Waiting 5 days');
  });
});

describe('formatWhen', () => {
  it('handles a missing or bad date', () => {
    expect(formatWhen(null)).toBe('Not yet');
    expect(formatWhen('nonsense')).toBe('Not yet');
  });

  it('formats a real date', () => {
    expect(formatWhen('2026-06-01T10:00:00Z')).toMatch(/2026|01\/06|1\/6/);
  });
});

describe('chips use design tokens only', () => {
  const statuses = ['approved', 'pending_review', 'needs_info', 'rejected', 'suspended', 'draft'];

  it('status chips have no hard-coded colours', () => {
    for (const status of statuses) {
      expect(statusChipClass(status)).not.toMatch(/#|\[|rgb|white/);
    }
  });

  it('file chips have no hard-coded colours', () => {
    for (const status of ['clean', 'rejected', 'expired', 'uploaded', 'scanning', 'scan_not_configured', 'x']) {
      expect(fileStatusClass(status)).not.toMatch(/#|\[|rgb|white/);
    }
  });

  it('rejected and suspended look the same, and approved looks different', () => {
    expect(statusChipClass('rejected')).toBe(statusChipClass('suspended'));
    expect(statusChipClass('approved')).not.toBe(statusChipClass('rejected'));
  });
});

describe('files', () => {
  it('names every file kind', () => {
    expect(fileKindLabel('government_id')).toBe('Government ID');
    expect(fileKindLabel('live_face')).toBe('Live face photo');
    expect(fileKindLabel('something_new')).toBe('Something new');
  });

  it('shows sizes in short form', () => {
    expect(fileSizeText(100)).toBe('1 KB');
    expect(fileSizeText(2048)).toBe('2 KB');
    expect(fileSizeText(1024 * 1024 * 1.5)).toBe('1.5 MB');
  });
});

describe('identity check text', () => {
  it('has a plain line for each result', () => {
    expect(identityCheckText('matched')).toBe('Face matched');
    expect(identityCheckText('mismatch_final')).toMatch(/Needs a person/);
    expect(identityCheckText('odd')).toBe('odd');
  });
});
