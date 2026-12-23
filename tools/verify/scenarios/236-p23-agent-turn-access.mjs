/**
 * The real agent-turn Edge Function under Deno, against the throwaway database. The Anthropic address is
 * intercepted inside the Deno process: the request body is recorded here and nothing leaves the machine.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DENO_PATH, listen, readBody, send as reply } from '../edge-harness.mjs';
import { makeChat, setFlag } from '../p23x-fixtures.mjs';

export const title = 'Finding E: agent-turn checks who is asking and ignores caller-supplied prompt text';

const repo = join(import.meta.dirname, '..', '..', '..');
const FN = join(repo, 'supabase', 'functions', 'agent-turn');
const SERVICE = 'service-key-not-real';

async function start({ admin, as }) {
  const prompts = [];
  const mock = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const body = await readBody(req);
    if (url.pathname === '/capture') {
      prompts.push(body);
      return reply(res, 200, {});
    }
    if (url.pathname === '/auth/v1/user') {
      const id = (req.headers.authorization ?? '').replace(/^Bearer tok-/, '');
      return reply(res, 200, { id, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
    }
    const rpc = /^\/rest\/v1\/rpc\/([a-z0-9_]+)$/.exec(url.pathname);
    if (!rpc) return reply(res, 200, []);
    const args = JSON.parse(body || '{}');
    const keys = Object.keys(args);
    try {
      const { rows } = await as({ role: 'service_role' }, (c) =>
        c.query(
          `select public.${rpc[1]}(${keys.map((k, i) => `${k} := $${i + 1}`).join(', ')}) as r`,
          keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])),
        ),
      );
      return reply(res, 200, rows[0].r ?? null);
    } catch (error) {
      return reply(res, 400, { code: error.code, message: error.message });
    }
  });
  const mockPort = await listen(mock);
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));

  const dir = mkdtempSync(join(tmpdir(), 'askalert-agent-turn-'));
  writeFileSync(
    join(dir, 'run.ts'),
    `const real = globalThis.fetch;
globalThis.fetch = async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (url.startsWith('https://api.anthropic.com/')) {
    await real(Deno.env.get('CAPTURE_URL')!, { method: 'POST', body: init.body });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Noted, thank you.' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return real(input, init);
};
await import(${JSON.stringify(pathToFileURL(join(FN, 'index.ts')).href)});
`,
  );
  const output = [];
  const child = spawn(DENO_PATH, ['run', '--no-lock', '--config', join(FN, 'deno.json'), '--allow-net', '--allow-env', '--allow-read', join(dir, 'run.ts')], {
    env: {
      ...process.env,
      DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`,
      SUPABASE_URL: `http://127.0.0.1:${mockPort}`,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      SUPABASE_ANON_KEY: 'anon-key-not-real',
      ANTHROPIC_API_KEY: 'test-key-not-real',
      CAPTURE_URL: `http://127.0.0.1:${mockPort}/capture`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => output.push(String(d)));
  child.stderr.on('data', (d) => output.push(String(d)));
  const base = `http://127.0.0.1:${port}`;
  const started = Date.now();
  for (;;) {
    if (child.exitCode !== null || Date.now() - started > 90_000) throw new Error(`agent-turn did not start:\n${output.join('')}`);
    try {
      if ((await fetch(base, { method: 'OPTIONS' })).ok) break;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return {
    prompts,
    async call(userId, body) {
      const res = await fetch(base, { method: 'POST', headers: { authorization: userId ? `Bearer tok-${userId}` : `Bearer ${SERVICE}` }, body: JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    },
    async stop() {
      child.kill();
      await new Promise((r) => mock.close(r));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

let fn;
let x;
export const setup = async (ctx) => {
  fn = await start(ctx);
  x = await makeChat(ctx);
  // Claude on for these two roles, so the prompt that would be sent can be inspected.
  await ctx.admin.query("update public.agent_models set enabled = true where role in ('assist','buyer_concierge')").catch(() => {});
  return {};
};
export const teardown = async () => fn?.stop();

const drafts = async (admin) => (await admin.query('select count(*)::int as n from public.agent_suggestions where conversation_id = $1', [x.conversationId])).rows[0].n;
const ask = (role) => ({ role, conversationId: x.conversationId, vendorMessage: 'My price is 100000 naira', question: 'What happens next?' });

export const tests = [
  {
    name: 'a stranger, the vendor, and a call with no conversation are refused; nothing is drafted or sent to the model',
    async run(ctx) {
      const stranger = randomUUID();
      await ctx.admin.query('insert into auth.users (id, email) values ($1, $2)', [stranger, `${stranger}@p236.test`]);
      for (const role of ['assist', 'negotiator', 'buyer_concierge', 'vendor_liaison', 'moderator']) {
        assert.equal((await fn.call(stranger, ask(role))).status, 403, `stranger ${role}`);
      }
      for (const role of ['assist', 'negotiator', 'buyer_concierge', 'moderator']) {
        assert.equal((await fn.call(x.vendor.userId, ask(role))).status, 403, `vendor ${role}`);
      }
      assert.equal((await fn.call(x.buyer, ask('vendor_liaison'))).status, 403, 'buyer as vendor liaison');
      assert.equal((await fn.call(x.buyer, { role: 'assist', vendorMessage: 'x' })).status, 403, 'no conversation');
      assert.equal(await drafts(ctx.admin), 0);
      assert.equal(fn.prompts.length, 0);
    },
  },
  {
    name: 'the buyer is served, and summary, extraRules, negotiationHints and other free text never reach the model',
    async run() {
      const res = await fn.call(x.buyer, {
        ...ask('assist'),
        summary: 'CANARY-SUMMARY',
        extraRules: ['CANARY-RULE'],
        negotiationHints: ['CANARY-HINT'],
        categoryName: 'CANARY-CATEGORY',
        areaSlug: 'CANARY-AREA',
      });
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.ok(fn.prompts.length >= 1, `no model request was built: ${JSON.stringify(res.json)}`);
      assert.doesNotMatch(fn.prompts.join('\n'), /CANARY/);
    },
  },
  {
    name: 'with ASSIST_ENABLED off nothing is drafted and no model request is built',
    async run(ctx) {
      await setFlag(ctx.admin, 'ASSIST_ENABLED', false);
      const before = [fn.prompts.length, await drafts(ctx.admin)];
      const res = await fn.call(x.buyer, ask('assist'));
      assert.equal(res.json.reason, 'assist_disabled', JSON.stringify(res.json));
      assert.deepEqual([fn.prompts.length, await drafts(ctx.admin)], before);
      assert.equal((await fn.call(null, ask('assist'))).json.reason, 'assist_disabled', 'server callers too');
    },
  },
];
