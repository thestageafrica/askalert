/**
 * The WhatsApp job, run as deployed against the local database: the committed bundle, the real supabase-store.ts, and a
 * small stand-in for the Supabase client that speaks SQL as service_role. One `phone` is one WhatsApp number.
 */
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (rel) => import(pathToFileURL(join(repo, rel)).href);
const ident = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error(`bad identifier ${name}`);
  return `"${name}"`;
};

/** A second connection as service_role, for tests where two things happen at once. */
export async function serviceConnection(admin) {
  const client = new pg.Client({ host: admin.host, port: admin.port, user: admin.user, password: admin.password, database: admin.database });
  await client.connect();
  await client.query(`set request.jwt.claims = '{"role":"service_role"}'`);
  await client.query('set role service_role');
  return client;
}

export function supabaseClient(db) {
  // One connection runs one query at a time.
  let queue = Promise.resolve();
  const run = (sql, values) => {
    const next = queue.then(() => db.query(sql, values));
    queue = next.catch(() => {});
    return next;
  };
  const types = new Map();
  const columnTypes = async (table) => {
    if (!types.has(table)) {
      const rows = (await run("select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).rows;
      types.set(table, new Map(rows.map((r) => [r.column_name, r.data_type])));
    }
    return types.get(table);
  };
  const failure = (e) => ({ data: null, error: { message: e.message, code: e.code } });

  function from(table) {
    const state = { op: 'select', columns: '*', filters: [], order: null, limit: null, single: null, rows: null, patch: null, upsert: null, returning: false };
    const execute = async () => {
      try {
        const kinds = await columnTypes(table);
        const values = [];
        const bind = (column, value) => {
          values.push(value !== null && typeof value === 'object' && kinds.get(column) === 'jsonb' ? JSON.stringify(value) : value);
          return `$${values.length}`;
        };
        const where = () => {
          const parts = state.filters.map(([kind, column, value]) => {
            if (kind === 'eq') return `${ident(column)} = ${bind(column, value)}`;
            if (kind === 'neq') return `${ident(column)} <> ${bind(column, value)}`;
            if (kind === 'gte') return `${ident(column)} >= ${bind(column, value)}`;
            if (kind === 'lte') return `${ident(column)} <= ${bind(column, value)}`;
            if (kind === 'lt') return `${ident(column)} < ${bind(column, value)}`;
            if (kind === 'gt') return `${ident(column)} > ${bind(column, value)}`;
            if (kind === 'in') { values.push(value); return `${ident(column)}::text = any($${values.length}::text[])`; }
            if (kind === 'is') return `${ident(column)} is ${value === null ? 'null' : value ? 'true' : 'false'}`;
            if (kind === 'not') {
              const [op, raw] = value;
              if (op === 'is') return `${ident(column)} is not ${raw === null ? 'null' : raw}`;
              if (op === 'in') { values.push(String(raw).replace(/^\(|\)$/g, '').split(',')); return `not (${ident(column)}::text = any($${values.length}::text[]))`; }
              throw new Error(`not.${op} is not supported`);
            }
            if (kind === 'or') {
              return `(${column.split(',').map((clause) => {
                const [c, op, ...rest] = clause.split('.');
                if (op === 'eq') return `${ident(c)} = ${bind(c, rest.join('.'))}`;
                if (op === 'is' && rest[0] === 'null') return `${ident(c)} is null`;
                throw new Error(`or.${op} is not supported`);
              }).join(' or ')})`;
            }
            throw new Error(`filter ${kind} is not supported`);
          });
          return parts.length ? ` where ${parts.join(' and ')}` : '';
        };
        let sql;
        if (state.op === 'insert' || state.op === 'upsert') {
          const rows = Array.isArray(state.rows) ? state.rows : [state.rows];
          const columns = Object.keys(rows[0]).filter((c) => rows[0][c] !== undefined);
          sql = `insert into public.${ident(table)} (${columns.map(ident).join(', ')}) values ${rows.map((row) => `(${columns.map((c) => bind(c, row[c])).join(', ')})`).join(', ')}`;
          if (state.op === 'upsert') {
            const conflict = (state.upsert?.onConflict ?? '').split(',').map((c) => c.trim()).filter(Boolean);
            const target = conflict.length ? `(${conflict.map(ident).join(', ')})` : '';
            const update = columns.filter((c) => !conflict.includes(c));
            sql += state.upsert?.ignoreDuplicates || !conflict.length || !update.length
              ? ` on conflict ${target} do nothing`
              : ` on conflict ${target} do update set ${update.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(', ')}`;
          }
          sql += ' returning *';
        } else if (state.op === 'update') {
          const columns = Object.keys(state.patch).filter((c) => state.patch[c] !== undefined);
          sql = `update public.${ident(table)} set ${columns.map((c) => `${ident(c)} = ${bind(c, state.patch[c])}`).join(', ')}`;
          sql += `${where()} returning *`;
        } else if (state.op === 'delete') {
          sql = `delete from public.${ident(table)}${where()} returning *`;
        } else {
          sql = `select * from public.${ident(table)}${where()}`;
          if (state.order) sql += ` order by ${ident(state.order[0])} ${state.order[1] ? 'asc' : 'desc'}`;
          if (state.limit != null) sql += ` limit ${Number(state.limit)}`;
        }
        const rows = (await run(sql, values)).rows;
        if (state.single === 'single' && rows.length !== 1) return { data: null, error: { message: 'expected one row', code: 'PGRST116' } };
        return { data: state.single ? (rows[0] ?? null) : rows, error: null };
      } catch (e) {
        return failure(e);
      }
    };
    const q = {
      select: (columns) => { state.columns = columns ?? '*'; return q; },
      insert: (rows) => { state.op = 'insert'; state.rows = rows; return q; },
      upsert: (rows, options) => { state.op = 'upsert'; state.rows = rows; state.upsert = options; return q; },
      update: (patch) => { state.op = 'update'; state.patch = patch; return q; },
      delete: () => { state.op = 'delete'; return q; },
      order: (column, options) => { state.order = [column, options?.ascending === true]; return q; },
      limit: (n) => { state.limit = n; return q; },
      maybeSingle: () => { state.single = 'maybe'; return execute(); },
      single: () => { state.single = 'single'; return execute(); },
      then: (resolve, reject) => execute().then(resolve, reject),
      or: (expression) => { state.filters.push(['or', expression, null]); return q; },
      not: (column, op, value) => { state.filters.push(['not', column, [op, value]]); return q; },
    };
    for (const kind of ['eq', 'neq', 'gte', 'lte', 'lt', 'gt', 'in', 'is']) q[kind] = (column, value) => { state.filters.push([kind, column, value]); return q; };
    return q;
  }

  const shapes = new Map();
  const rpc = async (fn, args = {}) => {
    try {
      if (!shapes.has(fn)) {
        shapes.set(fn, (await run("select bool_or(proretset) as set from pg_proc where pronamespace = 'public'::regnamespace and proname = $1", [fn])).rows[0].set);
      }
      const keys = Object.keys(args).filter((k) => args[k] !== undefined);
      const list = keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ');
      const values = keys.map((k) => {
        const v = args[k];
        if (v === null || typeof v !== 'object') return v;
        return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : JSON.stringify(v);
      });
      if (shapes.get(fn)) return { data: (await run(`select * from public.${ident(fn)}(${list})`, values)).rows, error: null };
      return { data: (await run(`select public.${ident(fn)}(${list}) as r`, values)).rows[0].r, error: null };
    } catch (e) {
      return failure(e);
    }
  };
  return { from, rpc };
}

export const waConfig = (over = {}) => ({
  phoneNumberId: 'PNID_WA', phoneHashSecret: 'wa-test', liveEnabled: true, replyMode: 'live', allowlist: [],
  inboundRatePerMinute: 1000, siteUrl: 'https://www.askalert.com', mediaDownload: false, pilotCaptureOverride: false, firstContactEnabled: true,
  ...over,
});

let counter = 0;
export const newNumber = () => `23481${String(Date.now()).slice(-5)}${String((counter += 1)).padStart(3, '0')}`;

/**
 * One number talking to AskAlert. `say` sends a text (or a tap) through the deployed bundle and returns what was queued
 * in reply. `config` overrides the WhatsApp settings. `userId` is the person's WhatsApp user ID; with `waId: null` no number is sent.
 */
export async function waPhone(admin, { waId = newNumber(), userId = null, config = {}, db = null, media = null } = {}) {
  const { processWhatsAppWebhookJob } = await load('supabase/functions/process-jobs/whatsapp-bundle.js');
  const { createSupabaseWhatsAppStore } = await load('supabase/functions/process-jobs/supabase-store.ts');
  const connection = db ?? (await serviceConnection(admin));
  const logs = [];
  const store = createSupabaseWhatsAppStore(supabaseClient(connection), (fields) => logs.push(fields));
  const settings = waConfig(config);
  const phoneE164 = waId ? `+${waId}` : null;

  const send = async (message, { wamid = `wamid.wa.${randomUUID()}` } = {}) => {
    const before = (await admin.query('select id from public.whatsapp_outbox')).rows.map((r) => r.id);
    const result = await processWhatsAppWebhookJob({
      config: settings, store, ...(media ? { media } : {}), eventIds: [`whatsapp:${wamid}`],
      payload: { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: settings.phoneNumberId, display_phone_number: '2348000000000' }, contacts: [{ ...(waId ? { wa_id: waId } : {}), ...(userId ? { user_id: userId } : {}), profile: { name: 'Test Buyer' } }], messages: [{ ...(waId ? { from: waId } : {}), ...(userId ? { from_user_id: userId } : {}), id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] },
    });
    const replies = (await admin.query('select payload, status from public.whatsapp_outbox where not (id = any($1::uuid[])) order by created_at, idempotency_key', [before])).rows;
    const text = replies.map((r) => [r.payload.body, ...(r.payload.buttons ?? []).map((b) => b.title), ...(r.payload.rows ?? []).map((b) => b.title)].join(' | ')).join('\n');
    return { result, replies, text };
  };

  return {
    waId,
    phoneE164,
    store,
    logs,
    send,
    say: (body, options) => send({ type: 'text', text: { body } }, options),
    tap: (id, title = id) => send({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } }),
    /** The last queued message's choices, so a test can tap what the bot actually offered. */
    async choices() {
      const row = (await admin.query(
        'select o.payload from public.whatsapp_outbox o join public.whatsapp_identities i on i.id = o.identity_id where i.phone_e164 = $1 and (o.payload ? \'buttons\' or o.payload ? \'rows\') order by o.created_at desc, o.idempotency_key desc limit 1',
        [phoneE164],
      )).rows[0];
      return [...(row?.payload.buttons ?? []), ...(row?.payload.rows ?? [])];
    },
    identity: async () => (await admin.query('select * from public.whatsapp_identities where phone_e164 = $1', [phoneE164])).rows[0] ?? null,
    async close() {
      if (!db) await connection.end();
    },
  };
}

/** A coming date, with its year: the free-text reader takes a day and month as this year. */
export const soon = () => new Date(Date.now() + 20 * 86400_000).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

/**
 * Answers the capture questions the bot asks, from the reply to the buyer's first words, up to Submit. Returns the reply
 * to Submit.
 */
export async function answerCapture(phone, reply, { service = 'ac-repair', place = 'lekki', mode = 'match', stopAtConfirm = false } = {}) {
  let r = reply;
  for (let step = 0; step < 20; step += 1) {
    const said = r.replies.map((x) => x.payload.body ?? '').join(' ');
    const choices = r.replies.flatMap((x) => [...(x.payload.buttons ?? []), ...(x.payload.rows ?? [])]);
    const find = (re) => choices.find((c) => re.test(c.id));
    const tap = (choice) => phone.tap(choice.id, choice.title);
    if (find(/confirm:submit/)) return stopAtConfirm ? r : tap(find(/confirm:submit/));
    if (find(/services:done/)) r = await tap(find(/services:done/));
    else if (find(new RegExp(`service:${service}$`))) r = await tap(find(new RegExp(`service:${service}$`)));
    else if (find(/:category:home-care$/)) r = await tap(find(/:category:home-care$/));
    else if (find(/:type:/)) r = await tap(find(/:type:/));
    else if (find(/state:lagos/)) r = await tap(find(/state:lagos/));
    else if (find(new RegExp(`place:${place}$`))) r = await tap(find(new RegExp(`place:${place}$`)));
    else if (find(/budget:skip/)) r = await tap(find(/budget:skip/));
    else if (find(new RegExp(`mode:${mode}$`))) r = await tap(find(new RegExp(`mode:${mode}$`)));
    else if (/date/i.test(said)) r = await phone.say(soon());
    else if (/how many|number/i.test(said)) r = await phone.say('1');
    else throw new Error(`capture stopped at: ${said.slice(0, 160)}`);
  }
  throw new Error('capture did not reach Submit');
}
