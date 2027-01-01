import { expect, it } from 'vitest';
import { countOf, pluralOf } from './plural';

it('says one of a thing without an s', () => {
  expect([0, 1, 2].map((n) => countOf(n, 'vendor'))).toEqual(['0 vendors', '1 vendor', '2 vendors']);
  expect([1, 3].map((n) => countOf(n, 'reply', 'replies'))).toEqual(['1 reply', '3 replies']);
});

it('makes the plural of a unit name', () => {
  expect(['unit', 'box', 'box of 12', 'pieces', 'dress', 'battery', 'tray', 'bunch', 'kg', 'kg in bags'].map(pluralOf)).toEqual(['units', 'boxes', 'boxes of 12', 'pieces', 'dresses', 'batteries', 'trays', 'bunches', 'kg', 'kg in bags']);
});
