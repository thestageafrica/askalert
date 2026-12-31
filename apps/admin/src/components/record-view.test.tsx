import { expect, it } from 'vitest';
import { recordLines } from './record-view';

it('turns a stored record into lines a person can read', () => {
  expect(recordLines({ ok: true, ran_at: '2026-12-31T09:00:00Z', jobs: { retried: 2, dead: null }, kinds: ['a', 'b'] })).toEqual([
    { label: 'Ok', value: 'Yes' },
    { label: 'Ran at', value: expect.stringMatching(/31 Dec 2026.*10:00/) },
    { label: 'Jobs, retried', value: '2' },
    { label: 'Jobs, dead', value: 'None' },
    { label: 'Kinds', value: 'a, b' },
  ]);
});
it('stops going deeper after three levels and reads an empty record', () => {
  expect(recordLines({ a: { b: { c: { d: 1 } } } })).toEqual([{ label: 'A, b, c', value: '{"d":1}' }]);
  expect(recordLines({})).toEqual([]);
});
