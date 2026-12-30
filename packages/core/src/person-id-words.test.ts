import { describe, expect, it } from 'vitest';
import { PERSON_ID_WORDS, peopleCount } from './person-id-words';

describe('words about IDs', () => {
  it('says one person and two people', () => {
    expect([0, 1, 2, 1200].map(peopleCount)).toEqual(['0 people', '1 person', '2 people', '1,200 people']);
  });
  it('never presents the ID as a secret or a login', () => {
    expect(PERSON_ID_WORDS.notSecret).toContain('not a password');
    expect(PERSON_ID_WORDS.staffWarning).toContain('does not prove');
  });
});
