/** The plural of a unit or a thing: "box" is "boxes", "box of 12" is "boxes of 12", "pieces" stays as it is. */
export function pluralOf(word: string): string {
  const [head = '', ...rest] = word.trim().split(/( of | in )/);
  const many = /(?:ss|us|x|z|ch|sh)$/i.test(head) ? `${head}es` : /s$/i.test(head) ? head : /[^aeiou]y$/i.test(head) ? `${head.slice(0, -1)}ies` : `${head}s`;
  return many + rest.join('');
}

/** "1 vendor", "2 vendors". Give the second form only when the plural is not a regular one: countOf(n, 'person', 'people'). */
export const countOf = (n: number, one: string, many = pluralOf(one)): string => `${n} ${n === 1 ? one : many}`;
