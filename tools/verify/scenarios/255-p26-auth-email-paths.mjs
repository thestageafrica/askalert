/**
 * Every sign-in email path, run as the roles it really uses, so a later grant change cannot silently break one:
 * anon (the phone check before sign-up), supabase_auth_admin (Supabase Auth writing auth.users), and the real
 * send-auth-email Edge Function under Deno, called with a signed Auth hook request. No mail leaves the machine.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DENO_PATH, listen, readBody, send } from '../edge-harness.mjs';

export const title = 'Sign-up, sign-in link, password reset and change email, each as its real role';

const repo = join(import.meta.dirname, '..', '..', '..');
const secret = randomBytes(32).toString('base64');
const sent = [];
let provider;
let child;
let hook;
const output = [];

export async function setup({ admin }) {
  // Supabase Auth's own role: it owns the auth schema and holds nothing in public beyond what PUBLIC holds.
  await admin.query(`do $$ begin create role supabase_auth_admin nologin noinherit; exception when duplicate_object then null; end $$`);
  await admin.query('grant usage on schema auth to supabase_auth_admin; grant all on all tables in schema auth to supabase_auth_admin');

  provider = createServer(async (req, res) => {
    sent.push(JSON.parse(await readBody(req)));
    send(res, 200, { id: 'fake' });
  });
  const providerPort = await listen(provider);
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  // The shared harness names the Windows binary; CI runs on Linux and starts with an empty Deno cache.
  const deno = existsSync(DENO_PATH) ? DENO_PATH : join(import.meta.dirname, '..', 'node_modules', '.bin', 'deno');
  child = spawn(
    deno,
    ['run', ...(process.env.CI ? [] : ['--cached-only']), '--config', join(repo, 'supabase', 'functions', 'send-auth-email', 'deno.json'), '--no-lock', '--allow-net=127.0.0.1', '--allow-env', join(import.meta.dirname, '..', 'auth-email-entry.ts')],
    {
      env: {
        ...process.env,
        DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`,
        FAKE_PROVIDER_URL: `http://127.0.0.1:${providerPort}/`,
        SEND_EMAIL_HOOK_SECRET: `v1,whsec_${secret}`,
        RESEND_API_KEY: 'not-a-real-key',
        BREVO_API_KEY: '',
        EMAIL_FROM: 'AskAlert <auth@askalert.com>',
        SUPABASE_URL: 'https://project.test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.on('data', (d) => output.push(String(d)));
  child.stderr.on('data', (d) => output.push(String(d)));
  hook = `http://127.0.0.1:${port}/`;
  const started = Date.now();
  for (;;) {
    if (child.exitCode !== null) throw new Error(`Deno exited early:\n${output.join('')}`);
    try {
      await fetch(hook);
      break;
    } catch {
      if (Date.now() - started > 90_000) throw new Error(`function did not start:\n${output.join('')}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  // One throwaway request first: a cold function on a busy machine can outlast the 4 second provider timeout.
  await callHook({ user: { id: randomUUID(), email: 'warm@p255.test' }, email_data: emailData('signup') });
  return {};
}

export async function teardown() {
  child?.kill();
  await new Promise((resolve) => provider?.close(resolve));
}

/** What Supabase Auth posts to the Send Email hook, signed the way it signs it. */
async function callHook(payload, key = secret) {
  const body = JSON.stringify(payload);
  const id = `msg_${randomUUID()}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', Buffer.from(key, 'base64')).update(`${id}.${ts}.${body}`).digest('base64');
  const res = await fetch(hook, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${signature}` },
    body,
  });
  return { status: res.status, body: await res.json() };
}

const emailData = (action, extra = {}) => ({
  token: '123456',
  token_hash: `hash-${randomUUID()}`,
  redirect_to: 'https://www.askalert.com/auth/callback/',
  email_action_type: action,
  site_url: 'https://project.test',
  token_new: '',
  token_hash_new: '',
  ...extra,
});

const asAuth = (as, sql, params) => as({ role: 'supabase_auth_admin' }, (c) => c.query(sql, params));

async function signUp(admin, as) {
  const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
  const taken = await as({ role: 'anon' }, (c) => c.query('select public.is_phone_taken($1, null) as t', [phone]));
  assert.equal(taken.rows[0].t, false);
  const id = randomUUID();
  await asAuth(as, `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::jsonb)`, [
    id,
    `${id}@p255.test`,
    JSON.stringify({ display_name: 'P255', phone_e164: phone }),
  ]);
  const { rows } = await admin.query(
    `select (select count(*) from public.profiles where id = $1)::int as profiles,
            (select count(*) from public.user_roles where user_id = $1)::int as roles,
            (select count(*) from public.user_settings where user_id = $1)::int as settings`,
    [id],
  );
  assert.deepEqual(rows[0], { profiles: 1, roles: 1, settings: 1 });
  return { id, email: `${id}@p255.test` };
}

async function mailed(payload, expected) {
  const before = sent.length;
  const result = await callHook(payload);
  assert.deepEqual(result, { status: 200, body: {} });
  const mails = sent.slice(before);
  assert.deepEqual(mails.map((m) => m.to[0]), expected);
  for (const mail of mails) {
    assert.equal(mail.from, 'AskAlert <auth@askalert.com>');
    assert.ok(mail.html.includes('https://project.test/auth/v1/verify?'), 'no confirmation link');
  }
  return mails;
}

export const tests = [
  {
    name: 'sign-up: the phone check as anon, the account as supabase_auth_admin, the confirmation email',
    async run({ admin, as }) {
      const user = await signUp(admin, as);
      await mailed({ user, email_data: emailData('signup') }, [user.email]);
    },
  },
  {
    name: 'sign-in link: Auth updates the account and the link is emailed',
    async run({ admin, as }) {
      const user = await signUp(admin, as);
      await asAuth(as, 'update auth.users set updated_at = now() where id = $1', [user.id]);
      await mailed({ user, email_data: emailData('magiclink') }, [user.email]);
    },
  },
  {
    name: 'password reset: Auth updates the account and the link is emailed',
    async run({ admin, as }) {
      const user = await signUp(admin, as);
      await asAuth(as, 'update auth.users set updated_at = now() where id = $1', [user.id]);
      await mailed({ user, email_data: emailData('recovery') }, [user.email]);
    },
  },
  {
    name: 'change email: both addresses are asked, and Auth can write the new address',
    async run({ admin, as }) {
      const user = await signUp(admin, as);
      const next = `new-${user.email}`;
      await mailed(
        { user: { ...user, new_email: next }, email_data: emailData('email_change', { token_new: '654321', token_hash_new: `hash-${randomUUID()}` }) },
        [user.email, next],
      );
      await asAuth(as, 'update auth.users set email = $2 where id = $1', [user.id, next]);
    },
  },
  {
    name: 'no function fired by auth.users needs a grant Auth does not have',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select p.proname as name, p.prosecdef as definer from pg_trigger t join pg_proc p on p.oid = t.tgfoid
          where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal`,
      );
      assert.ok(rows.length > 0);
      assert.deepEqual(rows.filter((r) => !r.definer).map((r) => r.name), []);
    },
  },
  {
    name: 'a request signed with another secret sends nothing',
    async run() {
      const before = sent.length;
      const result = await callHook({ user: { id: randomUUID(), email: 'x@p255.test' }, email_data: emailData('signup') }, randomBytes(32).toString('base64'));
      assert.equal(result.status, 401);
      assert.equal(sent.length, before);
    },
  },
];
