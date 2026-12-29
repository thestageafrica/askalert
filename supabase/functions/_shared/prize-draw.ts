/**
 * The server side of the Prize Draw. Fetches the public random number that was announced before the draw and hands it to the database, which works
 * out the ticket. The number is taken from two separate servers of the drand network. It is used only when each answer is for the announced round,
 * is signed by the drand network (drand-verify.ts) and is the SHA-256 of that signature, and the servers that answered agree. Logs nothing about
 * anybody.
 */
import { DRAND_CHAIN, type VerifySignature } from './drand-verify.ts';

export const DRAND_SERVERS = ['https://api.drand.sh', 'https://drand.cloudflare.com'] as const;
const HEX = /^[0-9a-f]+$/;

type Rpc = (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
export type PrizeDeps = { rpc: Rpc; get: (url: string) => Promise<unknown>; signed: VerifySignature; mail: (to: string) => Promise<boolean> };

/** The random number in one answer, or null when it is for another round, drand did not sign it, or its number is not the SHA-256 of its signature. */
export async function readRound(answer: unknown, round: number, signed: VerifySignature): Promise<string | null> {
  const { round: got, randomness, signature } = (answer ?? {}) as { round?: unknown; randomness?: unknown; signature?: unknown };
  if (got !== round || typeof randomness !== 'string' || typeof signature !== 'string') return null;
  if (randomness.length !== 64 || signature.length !== 96 || !HEX.test(randomness) || !HEX.test(signature)) return null;
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
  return hash === randomness && (await signed(round, signature)) ? randomness : null;
}

export async function publicNumber(get: PrizeDeps['get'], round: number, signed: VerifySignature): Promise<string | null> {
  const answers = await Promise.all(DRAND_SERVERS.map((server) => get(`${server}/${DRAND_CHAIN}/public/${round}`).then((answer) => readRound(answer, round, signed), () => null)));
  const good = answers.filter((value): value is string => value !== null);
  return good.length > 0 && new Set(good).size === 1 ? good[0]! : null;
}

export async function runPrizeDraws({ rpc, get, signed, mail }: PrizeDeps): Promise<{ drawn: number; missed: number; mailed: number }> {
  const done = { drawn: 0, missed: 0, mailed: 0 };
  const { data, error } = await rpc('service_prize_work');
  if (error) throw new Error('prize_work_failed');
  const work = (data ?? {}) as { draws?: { id: string; round: number }[]; mails?: { id: string; email: string }[] };
  for (const draw of work.draws ?? []) {
    const value = await publicNumber(get, draw.round, signed);
    if (value === null) {
      await rpc('service_prize_missed', { p_draw: draw.id });
      done.missed += 1;
      continue;
    }
    const out = await rpc('service_prize_draw', { p_draw: draw.id, p_round: draw.round, p_value: value });
    if (out.error) throw new Error('prize_draw_failed');
    done.drawn += 1;
  }
  for (const winner of work.mails ?? []) {
    const ok = await mail(winner.email).catch(() => false);
    await rpc('service_prize_mailed', { p_winner: winner.id, p_ok: ok });
    if (ok) done.mailed += 1;
  }
  return done;
}

export const fetchJson: PrizeDeps['get'] = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('drand_unavailable');
  return response.json();
};
