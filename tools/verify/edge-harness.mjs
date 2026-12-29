import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DENO = join(here, 'node_modules', '@deno', 'win32-x64', 'deno.exe');
const FUNCTION_FILE = join(here, '..', '..', 'supabase', 'functions', 'vendor-identity-check', 'index.ts');

export const BYTID_TEST_KEY = 'test-key-not-a-real-key';
export const APP_ORIGIN = 'https://app.test';
export const SERVICE_KEY = 'service-key-not-real';

export const DENO_PATH = DENO;

export function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

export function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export function send(res, status, body, headers = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(text);
}

/** Functions the Edge Function may call, and the shape PostgREST gives back for each. */
const RPC_SHAPES = {
  vendor_identity_state: 'rows',
  vendor_identity_check_inputs: 'rows',
  vendor_identity_quota: 'rows',
  record_vendor_identity_check: 'scalar',
  record_vendor_identity_liveness: 'void',
  record_identity_check_start: 'scalar',
  record_identity_check_outcome: 'scalar',
  second_step_state: 'scalar',
  claim_vendor_status_emails: 'rows',
  finish_vendor_status_email: 'void',
};

/**
 * A stand-in for the Supabase HTTP API (auth and PostgREST) backed by the real throwaway
 * Postgres. RPC calls use named arguments, so a wrong parameter name in the function fails here.
 */
export async function startSupabaseMock({ admin, as }) {
  const tokens = new Map(); // token -> user id
  const calls = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    calls.push(`${req.method} ${url.pathname}`);
    try {
      if (url.pathname === '/auth/v1/user') {
        const userId = tokens.get(bearer);
        if (!userId) return send(res, 401, { code: 401, msg: 'invalid JWT' });
        return send(res, 200, {
          id: userId,
          aud: 'authenticated',
          role: 'authenticated',
          email: `${userId}@verify.test`,
          app_metadata: {},
          user_metadata: {},
          created_at: new Date().toISOString(),
        });
      }

      if (bearer !== SERVICE_KEY && !url.pathname.startsWith('/auth/')) {
        // The function calls PostgREST with the service key. Anything else is a mistake.
        const apikey = req.headers.apikey ?? '';
        if (apikey !== SERVICE_KEY) return send(res, 401, { message: 'bad key' });
      }

      if (url.pathname === '/rest/v1/vendor_profiles') {
        const userId = (url.searchParams.get('user_id') ?? '').replace(/^eq\./, '');
        const { rows } = await as({ role: 'service_role' }, (c) =>
          c.query('select id, status::text as status from public.vendor_profiles where user_id = $1', [
            userId,
          ]),
        );
        return send(res, 200, rows);
      }

      if (url.pathname === '/rest/v1/app_settings') {
        const key = (url.searchParams.get('key') ?? '').replace(/^eq\./, '');
        const { rows } = await as({ role: 'service_role' }, (c) =>
          c.query('select value from public.app_settings where key = $1', [key]),
        );
        return send(res, 200, rows);
      }

      const rpc = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname);
      if (rpc && req.method === 'POST') {
        const name = rpc[1];
        const shape = RPC_SHAPES[name];
        if (!shape) return send(res, 404, { code: 'PGRST202', message: `no function ${name}` });
        const args = JSON.parse((await readBody(req)) || '{}');
        const keys = Object.keys(args);
        if (!keys.every((k) => /^p_[a-z_]+$/.test(k))) return send(res, 400, { message: 'bad argument name' });
        const named = keys.map((k, i) => `${k} := $${i + 1}`).join(', ');
        try {
          const { rows } = await as({ role: 'service_role' }, (c) =>
            c.query(`select * from public.${name}(${named})`, keys.map((k) => args[k])),
          );
          if (shape === 'rows') return send(res, 200, rows);
          if (shape === 'scalar') return send(res, 200, Object.values(rows[0] ?? {})[0] ?? null);
          return send(res, 204);
        } catch (error) {
          const status = error.code === '42501' ? 403 : 400;
          return send(res, status, { code: error.code ?? 'P0001', message: error.message, details: null, hint: null });
        }
      }

      return send(res, 404, { message: `unhandled ${req.method} ${url.pathname}` });
    } catch (error) {
      return send(res, 500, { message: String(error?.message ?? error) });
    }
  });
  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${port}`,
    tokenFor(userId) {
      const token = `tok-${userId}`;
      tokens.set(token, userId);
      return token;
    },
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

let globalBytidSessionCounter = 0;

/** A stand-in for Bytid. The test sets what it answers and reads what it was asked. */
async function startBytidMock() {
  const state = { liveness: 'passed', usable: true, faceMatch: 'matched', createStatus: 200 };
  const requests = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const body = await readBody(req);
    const record = {
      method: req.method,
      path: url.pathname,
      authorised: req.headers.authorization === `Bearer ${BYTID_TEST_KEY}`,
      body: body ? JSON.parse(body) : null,
    };
    requests.push(record);
    if (!record.authorised) return send(res, 401, { success: false });

    if (req.method === 'POST' && url.pathname === '/liveness/sessions') {
      if (state.createStatus !== 200) return send(res, state.createStatus, { success: false });
      globalBytidSessionCounter += 1;
      const n = globalBytidSessionCounter;
      return send(res, 200, {
        success: true,
        data: { id: `sess-${n}`, url: `https://liveness.bytid.test/s/${n}` },
      });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/liveness/sessions/')) {
      return send(res, 200, {
        success: true,
        data: { status: state.liveness, usable_for_face_match: state.usable },
      });
    }
    if (req.method === 'POST' && /^\/identity\/(nin|bvn)\/face-match$/.test(url.pathname)) {
      if (state.faceMatch === 'error') return send(res, 500, { success: false });
      if (state.faceMatch === 'unverified') {
        return send(res, 200, { success: true, data: { status: 'failed', face_match: null } });
      }
      return send(res, 200, {
        success: true,
        data: { status: 'verified', face_match: { status: state.faceMatch } },
      });
    }
    return send(res, 404, { success: false });
  });
  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    requests,
    reset() {
      state.liveness = 'passed';
      state.usable = true;
      state.faceMatch = 'matched';
      state.createStatus = 200;
      requests.length = 0;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Run the real Edge Function file under Deno, wired to the two stand-ins. */
export async function startEdgeHarness({ admin, as, envOverrides = {} }) {
  const supabase = await startSupabaseMock({ admin, as });
  const bytid = await startBytidMock();

  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));

  const output = [];
  const child = spawn(DENO, ['run', '--allow-net', '--allow-env', FUNCTION_FILE], {
    env: {
      ...process.env,
      DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`,
      SUPABASE_URL: supabase.url,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      BYTID_API_KEY: BYTID_TEST_KEY,
      BYTID_ENV: 'sandbox',
      BYTID_BASE_URL: bytid.url,
      VENDOR_APP_ORIGIN: APP_ORIGIN,
      ...envOverrides,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => output.push(String(d)));
  child.stderr.on('data', (d) => output.push(String(d)));
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });

  const base = `http://127.0.0.1:${port}`;
  const started = Date.now();
  for (;;) {
    if (exited) throw new Error(`Deno exited early:\n${output.join('')}`);
    try {
      const res = await fetch(base, { method: 'OPTIONS' });
      if (res.status === 204) break;
    } catch {
      // not up yet
    }
    if (Date.now() - started > 120_000) throw new Error(`Deno did not start:\n${output.join('')}`);
    await new Promise((r) => setTimeout(r, 500));
  }

  return {
    supabase,
    bytid,
    base,
    /** Everything the function printed so far. */
    logs: () => output.join(''),
    /** Call the function as a signed-in user (or with no token). */
    async call({ userId, token, body, method = 'POST', headers = {} }) {
      const auth = token ?? (userId ? supabase.tokenFor(userId) : null);
      const res = await fetch(base, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
          ...headers,
        },
        body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: res.status, json, headers: res.headers };
    },
    async stop() {
      child.kill();
      await supabase.close();
      await bytid.close();
    },
  };
}
