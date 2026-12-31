/** "1 vendor", "2 vendors". Give the second form only when adding an s is wrong: countOf(n, 'reply', 'replies'). */
export const countOf = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
