/**
 * Sending and checking refunds. The database decides who may send and records every answer; this talks to Flutterwave.
 *
 * Flutterwave (v3) has no idempotency key and no field for our own reference, so the attempt reference is written in
 * the refund's `comments` and looked for there. Anything unclear (timeout, 5xx) leaves the attempt 'sending': it is
 * checked, never resent by itself. Every call leaves one log line: the endpoint, the HTTP status and the start of the
 * answer, without keys, card data, names or contact details.
 */

export type RefundAttempt = {
  attempt_id: string;
  payment_id: string;
  state: string;
  reference: string;
  amount_minor: number;
  provider_refund_id: string | null;
  created_at: string;
  provider: string;
  flw_tx_id: string | null;
  earlier: Array<{ reference: string; created_at: string }>;
};

export type RefundDeps = {
  /** A service-role RPC call that throws on error. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  fetch: typeof fetch;
  key: string;
  now?: () => Date;
};

const BASE = 'https://api.flutterwave.com/v3';
const TIMEOUT_MS = 20_000;
const MAX_PAGES = 20;

type Found = { id: string; status: string };
type Lookup = { complete: boolean; found: Found | null; problem: string | null };
type Json = Record<string, unknown>;
type Answer = { http: number; body: unknown; problem: string | null };

const PRIVATE_FIELD = /name|email|phone|card|token|account|digits|secret|key|bvn|nin$|address|narration|customer|cvv|expiry|(^|_)ip$/i;

/** The first 300 characters of an answer, safe to log: private fields, long numbers, addresses and keys are taken out. */
export function answerForLog(body: unknown, raw: string): string {
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.slice(0, 5).map(clean);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value as Json).map(([k, v]) => [k, PRIVATE_FIELD.test(k) ? '(removed)' : clean(v)]));
  };
  return (body === null ? raw : JSON.stringify(clean(body)))
    .replace(/FLW(PUB|SEC)K[\w-]*/gi, '(removed)')
    .replace(/Bearer\s+\S+/gi, '(removed)')
    .replace(/[^\s"'<>]+@[^\s"'<>]+/g, '(removed)')
    .replace(/\+?\d[\d *-]{8,}\d/g, (run) => (run.replace(/\D/g, '').length >= 10 || run.includes('*') ? '#' : run))
    .slice(0, 300);
}

/** One request. `endpoint` is the name for the log, never the full address. A failure comes back as a short reason. */
async function call(deps: RefundDeps, endpoint: string, url: string, init: RequestInit = {}): Promise<Answer> {
  let http = 0;
  let raw = '';
  let body: unknown = null;
  let problem: string | null = null;
  try {
    const res = await deps.fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${deps.key}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    http = res.status;
    raw = await res.text();
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }
    if (!res.ok || (body as Json | null)?.status === 'error') {
      const said = body && typeof (body as Json).message === 'string' ? answerForLog(null, String((body as Json).message)).slice(0, 120) : '';
      problem = `http_${http}${said ? `: ${said}` : ''}`;
    } else if (body === null) problem = 'answer_not_understood';
  } catch (error) {
    problem = (error as Error)?.name === 'TimeoutError' ? 'timeout' : 'unreachable';
  }
  console.log(JSON.stringify({ event: 'flutterwave_call', endpoint, http_status: http || problem, answer: answerForLog(body, raw) }));
  return { http, body, problem };
}

const field = (row: Json, ...names: string[]): string => {
  for (const name of names) if (row[name] !== undefined && row[name] !== null) return String(row[name]);
  return '';
};
const commentOf = (row: Json) => field(row, 'comment', 'comments', 'Comment', 'Comments');

/** The refunds in an answer: inside `data` (one or a list), or the refund by itself, as Flutterwave's own page shows it. */
function refundsIn(body: unknown): Json[] {
  if (!body || typeof body !== 'object') return [];
  if (Array.isArray(body)) return body as Json[];
  const { data } = body as Json;
  if (Array.isArray(data)) return data as Json[];
  const one = (data && typeof data === 'object' ? data : body) as Json;
  const status = field(one, 'status', 'Status');
  return status && status !== 'success' && status !== 'error' ? [one] : [];
}

const retryLater = (problem: string | null) => problem === 'timeout' || problem === 'unreachable' || /^http_(5\d\d|408|429)/.test(problem ?? '');

/** Another question would get the same answer: Flutterwave is away, or it refuses our key. */
const askNoMore = (problem: string | null) => retryLater(problem) || /^http_40[13]/.test(problem ?? '');

/** Read one refund by an id. It counts only when it is the refund we asked for, by its id or by our reference. */
async function readRefund(deps: RefundDeps, endpoint: string, id: string, attempt: RefundAttempt): Promise<{ found: Found | null; problem: string | null }> {
  const { body, problem } = await call(deps, endpoint, `${BASE}/refunds/${encodeURIComponent(id)}`);
  if (problem) return { found: null, problem };
  for (const row of refundsIn(body)) {
    const rowId = field(row, 'id', 'ID', 'Id');
    const status = field(row, 'status', 'Status');
    if (status && ((rowId && rowId === attempt.provider_refund_id) || commentOf(row).includes(attempt.reference))) {
      return { found: { id: rowId || attempt.provider_refund_id || '', status }, problem: null };
    }
  }
  return { found: null, problem: 'answer_not_understood' };
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Is this row the refund we mean: by Flutterwave's own refund number, or by our reference in its comment? */
function isOurs(row: Json, references: string[], refundId: string | null): boolean {
  return (refundId !== null && field(row, 'id', 'ID', 'Id') === refundId) || references.some((r) => commentOf(row).includes(r));
}

/** The refunds of one payment: the list's documented `id` filter is the payment's transaction number. */
async function findByTransaction(deps: RefundDeps, attempt: RefundAttempt): Promise<{ found: Found | null; problem: string | null }> {
  const { body, problem } = await call(deps, 'GET /refunds?id={transaction id}', `${BASE}/refunds?id=${encodeURIComponent(attempt.flw_tx_id ?? '')}`);
  if (problem) return { found: null, problem };
  const row = refundsIn(body).find((one) => isOurs(one, [attempt.reference], attempt.provider_refund_id) && field(one, 'status', 'Status'));
  return { found: row ? { id: field(row, 'id', 'ID', 'Id'), status: field(row, 'status', 'Status') } : null, problem: null };
}

/**
 * Look through every refund since a date for one of our references, or for the refund number Flutterwave gave us.
 * `complete` is false unless every page was read. A failed refund counts only when it is asked for by its number.
 */
export async function findByReference(deps: RefundDeps, references: string[], since: string, refundId: string | null = null): Promise<Lookup> {
  const from = day(new Date(new Date(since).getTime() - 86_400_000));
  const to = day(new Date((deps.now?.() ?? new Date()).getTime() + 86_400_000));
  let problem: string | null = null;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const answer = await call(deps, 'GET /refunds (list)', `${BASE}/refunds?from=${from}&to=${to}&page=${page}`);
    problem = answer.problem;
    const body = answer.body as Json | null;
    const rows = Array.isArray(body) ? (body as Json[]) : body?.data;
    if (problem || !Array.isArray(rows)) {
      problem ??= 'answer_not_understood';
      break;
    }
    for (const row of rows as Json[]) {
      const status = field(row, 'status', 'Status');
      if (status && (status !== 'failed' || refundId !== null) && isOurs(row, references, refundId)) {
        return { complete: true, found: { id: field(row, 'id', 'ID', 'Id'), status }, problem: null };
      }
    }
    const info = (body?.meta as { page_info?: { current_page?: number; total_pages?: number } } | undefined)?.page_info;
    const total = Number(info?.total_pages ?? Number.NaN);
    // Without page numbers, or if the page asked for is not the one returned, we cannot know we saw everything.
    if (!Number.isFinite(total) || (total > 0 && Number(info?.current_page) !== page)) break;
    if (page >= total) return { complete: true, found: null, problem: null };
  }
  return { complete: false, found: null, problem: problem ?? 'list_not_complete' };
}

async function record(deps: RefundDeps, attemptId: string, found: Found): Promise<Record<string, unknown>> {
  return (await deps.rpc('service_refund_provider_status', {
    p_attempt_id: attemptId,
    p_provider_refund_id: found.id || null,
    p_status: found.status,
  })) as Record<string, unknown>;
}

async function refuse(deps: RefundDeps, attemptId: string, reason: string) {
  await deps.rpc('service_refund_send_failed', { p_attempt_id: attemptId, p_reason: reason });
  return { ok: false, state: 'approved', code: 'send_failed', reason };
}

/** Send one claimed attempt. Call only with what admin_claim_refund_send returned for this press. */
export async function sendRefund(deps: RefundDeps, attempt: RefundAttempt): Promise<Record<string, unknown>> {
  if (attempt.provider === 'sandbox') {
    await record(deps, attempt.attempt_id, { id: `sandbox_${attempt.attempt_id}`, status: 'completed-offline' });
    return { ok: true, state: 'sent' };
  }
  const txId = Number(attempt.flw_tx_id ?? 0);
  if (!deps.key || !Number.isSafeInteger(txId) || txId <= 0) return refuse(deps, attempt.attempt_id, 'provider_not_ready');

  // An earlier attempt may have reached the provider after all. Adopt it instead of sending again.
  if (attempt.earlier.length > 0) {
    const since = attempt.earlier.map((e) => e.created_at).sort()[0]!;
    const seen = await findByReference(deps, attempt.earlier.map((e) => e.reference), since);
    if (seen.found) {
      const result = await record(deps, attempt.attempt_id, seen.found);
      return { ok: true, state: result.state, adopted: true };
    }
    if (!seen.complete) return refuse(deps, attempt.attempt_id, 'could_not_check_provider_before_resending');
  }

  const { http, body, problem } = await call(deps, 'POST /transactions/{id}/refund', `${BASE}/transactions/${txId}/refund`, {
    method: 'POST',
    // Flutterwave takes naira; our amount is whole kobo.
    body: JSON.stringify({ amount: attempt.amount_minor / 100, comments: attempt.reference }),
  });
  const reply = body as Json | null;
  if (!problem && reply?.status === 'success') {
    const data = (reply.data ?? {}) as { id?: number | string; status?: string };
    const result = await record(deps, attempt.attempt_id, { id: String(data.id ?? ''), status: String(data.status ?? 'pending') });
    return { ok: true, state: result.state };
  }
  // A clear "no". 408, 409 and 429 do not say whether it was taken.
  if (http >= 400 && http < 500 && ![408, 409, 429].includes(http) && reply?.status === 'error') {
    return refuse(deps, attempt.attempt_id, String(reply.message ?? 'provider_rejected').replace(/\d{7,}/g, '#').slice(0, 200));
  }
  // Timeout, network trouble or an unclear answer: the request may have arrived.
  await deps.rpc('service_refund_checked', { p_attempt_id: attempt.attempt_id, p_not_found: false, p_error: problem ?? 'answer_not_understood' });
  console.error(JSON.stringify({ event: 'refund_send_unknown', attempt_id: attempt.attempt_id }));
  return { ok: false, state: 'sending', code: 'no_clear_answer', reason: problem ?? 'answer_not_understood' };
}

/**
 * Ask the provider what became of one attempt. Never sends.
 * `readMessages`: when Flutterwave answers but does not find the refund, read the message it sent us about it (number, our
 * reference and the amount must all agree). Only for a member of staff who presses the button, not for timers or messages.
 */
export async function checkRefund(deps: RefundDeps, attempt: RefundAttempt, readMessages = false): Promise<Record<string, unknown>> {
  if (attempt.state === 'sent') return { ok: true, state: 'sent' };
  if (!deps.key) return { ok: false, state: attempt.state, code: 'provider_not_ready' };
  const done = async (found: Found) => {
    const result = await record(deps, attempt.attempt_id, found);
    return { ok: true, state: result.state, provider_status: found.status };
  };
  // Every answer that did not help, so the screen shows what Flutterwave really said to each question.
  const said: string[] = [];
  const note = (where: string, problem: string | null) => {
    if (problem) said.push(`${where}=${problem}`);
  };
  let first: string | null = null;
  if (attempt.provider_refund_id) {
    const byId = await readRefund(deps, 'GET /refunds/{refund id}', attempt.provider_refund_id, attempt);
    if (byId.found) return done(byId.found);
    first = byId.problem;
    note('number', first);
  }
  if (!askNoMore(first) && attempt.flw_tx_id) {
    const byPayment = await findByTransaction(deps, attempt);
    if (byPayment.found) return done(byPayment.found);
    note('payment', byPayment.problem);
    if (retryLater(byPayment.problem)) first = byPayment.problem;
  }
  if (!askNoMore(first)) {
    const seen = await findByReference(deps, [attempt.reference], attempt.created_at, attempt.provider_refund_id);
    if (seen.found) return done(seen.found);
    // With a refund number from Flutterwave the refund exists, whatever the list says.
    if (seen.complete && !attempt.provider_refund_id) {
      await deps.rpc('service_refund_checked', { p_attempt_id: attempt.attempt_id, p_not_found: true, p_error: null });
      return { ok: true, state: attempt.state, code: 'not_found_at_provider' };
    }
    note('list', seen.problem ?? (seen.complete ? 'not_in_list' : 'list_not_complete'));
    if (retryLater(seen.problem)) first = seen.problem;
  }
  if (readMessages && attempt.provider_refund_id && !askNoMore(first)) {
    const status = (await deps.rpc('service_refund_saved_message', { p_attempt_id: attempt.attempt_id })) as string | null;
    if (status) return { ...(await done({ id: attempt.provider_refund_id, status })), from_message: true };
  }
  const reason = (retryLater(first) ? first : said.join(' | ')) || 'answer_not_understood';
  await deps.rpc('service_refund_checked', { p_attempt_id: attempt.attempt_id, p_not_found: false, p_error: reason });
  return { ok: false, state: attempt.state, code: 'could_not_check', reason, retry: retryLater(reason) };
}

/**
 * A refund message from Flutterwave. Only the id is believed; the status is read from Flutterwave. A repeat changes nothing.
 * Throws when Flutterwave could not be reached, so the queue tries again.
 */
export async function refundWebhook(deps: RefundDeps, payload: Json): Promise<string> {
  const id = refundIdFromWebhook(payload);
  if (!id) return 'no_refund_id';
  let attempt = (await deps.rpc('service_refund_attempt_by_provider', { p_provider_refund_id: id })) as RefundAttempt | null;
  if (!attempt) {
    // The answer to our own request may have been lost, so the id is new to us. Our reference is in the refund's comment.
    if (!deps.key) return 'provider_not_ready';
    const { body, problem } = await call(deps, 'GET /refunds/{refund id}', `${BASE}/refunds/${id}`);
    if (retryLater(problem)) throw new Error('refund_check_unreachable');
    const reference = refundsIn(body).map(commentOf).join(' ');
    attempt = reference ? ((await deps.rpc('service_refund_attempt_by_reference', { p_reference: reference })) as RefundAttempt | null) : null;
    if (!attempt) return 'not_our_refund';
  }
  const result = await checkRefund(deps, attempt);
  if (result.retry) throw new Error('refund_check_unreachable');
  return String(result.code ?? result.state ?? 'checked');
}

/** The HTTP status for a result: an admin must see a failure as a failure. */
export function refundHttpStatus(result: Record<string, unknown>): number {
  if (result.ok === true) return 200;
  if (result.code === 'provider_not_ready') return 503;
  if (result.code === 'already_sending' || result.code === 'nothing_to_send') return 409;
  return 502;
}

/** The refund id in a refund webhook, in either spelling. Nothing else in the message is believed. */
export function refundIdFromWebhook(payload: Record<string, unknown>): string {
  const data = (payload.data && typeof payload.data === 'object' ? payload.data : payload) as Record<string, unknown>;
  const id = String(data.id ?? '');
  return /^\d{1,15}$/.test(id) ? id : '';
}
