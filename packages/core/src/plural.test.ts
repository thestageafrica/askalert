import { expect, it } from 'vitest';
import { countOf } from './plural';

it('says one of a thing without an s', () => {
  expect([0, 1, 2].map((n) => countOf(n, 'vendor'))).toEqual(['0 vendors', '1 vendor', '2 vendors']);
  expect([1, 3].map((n) => countOf(n, 'reply', 'replies'))).toEqual(['1 reply', '3 replies']);
});
