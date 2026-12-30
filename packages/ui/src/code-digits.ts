/** What six digit boxes do with typing, pasting, autofill and Backspace. */

export const CODE_LENGTH = 6;

export type Boxes = { value: string; focus: number; complete: boolean };

const digitsOnly = (text: string): string => text.replace(/\D/g, '');

/** Typing, pasting or autofill in box `index`. A whole code fills all six wherever it lands. */
export function typeDigits(value: string, index: number, input: string): Boxes {
  const added = digitsOnly(input);
  if (!added) return { value, focus: index, complete: false };
  const at = added.length >= CODE_LENGTH ? 0 : Math.min(index, value.length);
  const next = (value.slice(0, at) + added + value.slice(at + added.length)).slice(0, CODE_LENGTH);
  return { value: next, focus: Math.min(at + added.length, CODE_LENGTH - 1), complete: next.length === CODE_LENGTH && next !== value };
}

/** Backspace empties this box, or, from an empty box, goes back and empties the one before. */
export function eraseDigit(value: string, index: number): Boxes {
  const at = index < value.length ? index : value.length - 1;
  if (at < 0) return { value, focus: 0, complete: false };
  const last = at === value.length - 1;
  return { value: value.slice(0, at) + value.slice(at + 1), focus: index < value.length && last ? at : Math.max(at - (index < value.length ? 1 : 0), 0), complete: false };
}
