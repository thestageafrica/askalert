/** Runs a read, and once more after a pause when it fails. Never a third time: after that a person presses Retry. */
export async function onceMore<T extends { error: unknown }>(read: () => Promise<T>, waitMs = 2000): Promise<T> {
  const first = await read();
  if (!first.error) return first;
  await new Promise((done) => setTimeout(done, waitMs));
  return read();
}
