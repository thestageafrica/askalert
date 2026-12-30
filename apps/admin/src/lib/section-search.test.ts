import { describe, expect, it } from 'vitest';
import { findSections } from './section-search';

const sections = [
  { id: 'money', label: 'Money', finds: ['Payout fee', 'Rates & fees'] },
  { id: 'features', label: 'Features', finds: ['Let buyers pay in two parts'] },
];

describe('findSections', () => {
  it('finds a setting by any of its words, whatever the case', () => {
    expect(findSections(sections, 'TWO parts')).toEqual([{ id: 'features', label: 'Features', text: 'Let buyers pay in two parts' }]);
    expect(findSections(sections, 'fee').map((f) => f.text)).toEqual(['Payout fee', 'Rates & fees']);
  });
  it('finds nothing for an empty box or an unknown word', () => {
    expect(findSections(sections, '  ')).toEqual([]);
    expect(findSections(sections, 'zebra')).toEqual([]);
  });
});
