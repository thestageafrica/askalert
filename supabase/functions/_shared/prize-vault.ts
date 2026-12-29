/**
 * Locks and opens a prize winner's details. The key is the Edge Function secret PRIZE_WINNER_KEY and is never in the database, a log or an
 * answer. To change it, set PRIZE_WINNER_KEY_2 (then _3, up to _9): the highest number locks new details, older ones still open what they locked
 * until process-jobs has written it again.
 */
type Reply = PromiseLike<{ data: unknown; error: { message?: string } | null }>;
export type Rpc = (name: string, args?: Record<string, unknown>) => Reply;
export type VaultKey = { id: string; secret: string };
export type PrizeType = 'PHYSICAL' | 'CASH' | 'VOUCHER';
type Details = Record<string, string>;

/** A shorter secret is treated as not set. */
export const KEY_LENGTH = 40;
/** The usable keys, newest first. */
export function readKeys(get: (name: string) => string | undefined): VaultKey[] {
  const keys: VaultKey[] = [];
  for (let n = 9; n >= 1; n -= 1) {
    const secret = (get(n === 1 ? 'PRIZE_WINNER_KEY' : `PRIZE_WINNER_KEY_${n}`) ?? '').trim();
    if (secret.length >= KEY_LENGTH) keys.push({ id: `k${n}`, secret });
  }
  return keys;
}

const text = new TextEncoder();
async function aesKey(key: VaultKey): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey('raw', text.encode(key.secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: text.encode('askalert'), info: text.encode('prize-winner-details') }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Ties the locked text to one winner and one key, so it cannot be moved to another row. */
const about = (winner: string, id: string) => text.encode(`${winner.toLowerCase()}|${id}`);

export async function seal(key: VaultKey, winner: string, details: Details): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: about(winner, key.id) }, await aesKey(key), text.encode(JSON.stringify(details))));
  return btoa(String.fromCharCode(...iv, ...locked));
}
/** Null when the key is not here or the text was changed. */
export async function unseal(keys: readonly VaultKey[], keyId: string, winner: string, sealed: string): Promise<Details | null> {
  const key = keys.find((k) => k.id === keyId);
  if (!key) return null;
  try {
    const bytes = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
    const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: about(winner, key.id) }, await aesKey(key), bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(open)) as Details;
  } catch {
    return null;
  }
}

const FIELDS: Record<PrizeType, readonly string[]> = { PHYSICAL: ['name', 'phone', 'way', 'address'], CASH: ['name', 'bank', 'account'], VOUCHER: ['name'] };
const isType = (value: unknown): value is PrizeType => typeof value === 'string' && value in FIELDS;
/** Only what this kind of prize needs, or null when something is missing or wrong. */
export function cleanDetails(type: PrizeType, input: unknown): Details | null {
  const given = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const read = (key: string, max: number) => (typeof given[key] === 'string' ? (given[key] as string).trim().slice(0, max) : '');
  const v: Details = { name: read('name', 100), phone: read('phone', 20), way: read('way', 10), address: read('address', 300), bank: read('bank', 80), account: read('account', 20) };
  if (v.name!.length < 3) return null;
  if (type === 'CASH' && (v.bank!.length < 3 || !/^[0-9]{10}$/.test(v.account!))) return null;
  if (type === 'PHYSICAL' && (!/^\+?[0-9]{10,15}$/.test(v.phone!) || !['deliver', 'pickup'].includes(v.way!) || (v.way === 'deliver' && v.address!.length < 10))) return null;
  return Object.fromEntries(FIELDS[type].map((key) => [key, v[key]!]));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODES = ['permission_denied', 'fresh_code_required', 'reason_required', 'not_found', 'prize_locked'] as const;
const codeOf = (error: { message?: string }) => CODES.find((code) => error.message?.includes(code)) ?? 'failed';
const STATUS: Record<string, number> = { permission_denied: 403, fresh_code_required: 403, not_found: 404, key_missing: 503, failed: 500 };
type Answer = { status: number; body: Record<string, unknown> };
const no = (code: string): Answer => ({ status: STATUS[code] ?? 400, body: { ok: false, code } });

export type VaultDeps = { userId: string; keys: readonly VaultKey[]; service: Rpc; asCaller: Rpc };
/** The two things a browser can ask: a winner sends details, a super admin opens them. */
export async function handlePrizeDetails(body: unknown, { userId, keys, service, asCaller }: VaultDeps): Promise<Answer> {
  const ask = (body ?? {}) as { action?: unknown; winner?: unknown; show_name?: unknown; details?: unknown; reason?: unknown };
  const winner = typeof ask.winner === 'string' && UUID.test(ask.winner) ? ask.winner : null;
  if (!winner) return no('fields_invalid');
  const newest = keys[0];
  if (!newest) return no('key_missing');
  if (ask.action === 'confirm') {
    const asked = await service('service_prize_asked', { p_user: userId, p_winner: winner });
    if (asked.error) return no(codeOf(asked.error));
    const details = isType(asked.data) ? cleanDetails(asked.data, ask.details) : null;
    if (!details) return no('fields_invalid');
    const done = await service('service_prize_confirm', { p_user: userId, p_winner: winner, p_name_consent: ask.show_name === true, p_key_id: newest.id, p_sealed: await seal(newest, winner, details) });
    return done.error ? no(codeOf(done.error)) : { status: 200, body: { ok: true } };
  }
  if (ask.action === 'open') {
    // The database decides who may, with the person's own sign-in, and writes the audit line.
    const found = await asCaller('admin_prize_details', { p_winner: winner, p_reason: typeof ask.reason === 'string' ? ask.reason : '' });
    if (found.error) return no(codeOf(found.error));
    const { prize_type: type, key_id: keyId, sealed } = (found.data ?? {}) as { prize_type?: unknown; key_id?: string; sealed?: string };
    const open = isType(type) && keyId && sealed ? await unseal(keys, keyId, winner, sealed) : null;
    if (!open || !isType(type)) return no('cannot_open');
    return { status: 200, body: { ok: true, details: Object.fromEntries(FIELDS[type].filter((key) => open[key]).map((key) => [key, open[key]])) } };
  }
  return no('fields_invalid');
}

/** Runs with the other jobs: says which key is in use, and writes again what an older key locked. */
export async function tendPrizeKeys(rpc: Rpc, keys: readonly VaultKey[]): Promise<{ ready: boolean; rewritten: number; unreadable: number }> {
  const newest = keys[0];
  const done = { ready: newest !== undefined, rewritten: 0, unreadable: 0 };
  if (newest) {
    const old = await rpc('service_prize_old_details', { p_key_id: newest.id });
    if (old.error) throw new Error('prize_key_failed');
    for (const row of (old.data ?? []) as { winner_id: string; key_id: string; sealed: string }[]) {
      const open = await unseal(keys, row.key_id, row.winner_id, row.sealed);
      if (!open) {
        done.unreadable += 1;
        continue;
      }
      const wrote = await rpc('service_prize_rewrite', { p_winner: row.winner_id, p_was: row.sealed, p_key_id: newest.id, p_sealed: await seal(newest, row.winner_id, open) });
      if (wrote.data === true) done.rewritten += 1;
    }
  }
  const said = await rpc('service_prize_key_seen', { p_key_id: newest?.id ?? null, p_unreadable: done.unreadable });
  if (said.error) throw new Error('prize_key_failed');
  return done;
}
