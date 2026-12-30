/**
 * A chat message typed on WhatsApp waits a few seconds before it leaves, so it can be cancelled (migration 521). The job runner starts once a
 * minute, so the run that queued it waits for it here, after its answer has gone. If the run ends early, the next one sends it.
 */
export async function sendHeldRelays(input: {
  /** Milliseconds until the next held message may leave. Null: none soon. */
  nextDue: () => Promise<number | null>;
  drain: () => Promise<unknown>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxMs?: number;
}): Promise<number> {
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = input.now ?? Date.now;
  const end = now() + (input.maxMs ?? 45_000);
  let rounds = 0;
  while (rounds < 6) {
    const due = await input.nextDue();
    if (due === null || now() + due > end) break;
    await sleep(due + 150);
    await input.drain();
    // "Sent" is queued by the sending itself.
    await input.drain();
    rounds += 1;
  }
  return rounds;
}
