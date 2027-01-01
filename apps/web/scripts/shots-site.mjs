/**
 * `pnpm shots:site`: real screens of the app for the homepage's "See it before you try it" row, made from DEMO data only.
 *
 * It starts the web app on this computer (port 3101) pointed at a server address that goes nowhere (127.0.0.1:54399), and the
 * browser answers every call to that address itself with the demo answers below, the same way e2e-signed-in/fake-server.ts does.
 * Nothing outside this computer is called, and production is never touched. Vendor names say "Example"; every amount adds up.
 * Each screen is 390 x 844 at 2x; the browser's own encoder writes public/site-shots/<name>-780.webp and <name>-390.webp, and
 * public/site-shots/manifest.json lists the screens that were made, so the homepage shows only those.
 * Run it again whenever one of these app screens changes (docs/DEPLOY_MANIFEST.md says so).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(web, 'public', 'site-shots');
const PORT = 3101;
const BASE = `http://localhost:${PORT}`;
const FAKE = 'http://127.0.0.1:54399';
const USER = '11111111-1111-4111-8111-111111111111';
const REQUEST = '22222222-2222-4222-8222-222222222222';
const BOOKING = '33333333-3333-4333-8333-333333333333';
const CHAT = '66666666-6666-4666-8666-666666666666';
const at = new Date(Date.now() - 3_600_000).toISOString();
/** Scrolls so `target` sits `gap` px under the top of the screen. */
const toTop = async (page, target, gap) => {
  await target.evaluate((el, g) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - g, behavior: 'instant' }), gap);
};
// The made-up vendor account the vendor screen needs.
const VENDOR_ROW = { id: 'vp-demo', entity_type: 'business', display_name: 'Example Cool Air Services', date_of_birth: null, business_name: 'Example Cool Air Services', id_number_kind: null, nin_last4: null, bvn_last4: null,
  category_slugs: ['home-care'], area_slugs: ['lekki-phase-1'], weekly_hours: [], blackout_dates: [], current_step: 'review', status: 'approved', verification_tiers: ['id'], submitted_at: null, updated_at: new Date().toISOString(), onboarding_data: {} };

// Demo job: AC repair, 2 units. All amounts in kobo; three example offers.
const QUOTES = [
  { id: 'q1', name: 'Example Cool Air Services', amount: 4_500_000, rating: 4.8, count: 31, minutes: 12, slot: 'Saturday, 10am', recommended: true },
  { id: 'q2', name: 'Example Lekki Fix-It', amount: 5_200_000, rating: 4.6, count: 18, minutes: 25, slot: 'Friday, 2pm', recommended: false },
  { id: 'q3', name: 'Example Breeze Technicians', amount: 5_800_000, rating: 4.9, count: 44, minutes: 40, slot: 'Sunday, 9am', recommended: false },
].map((q) => ({
  id: q.id, offer_id: null, vendor_profile_id: `vp-${q.id}`, vendor_name: q.name, verification_tiers: ['id'], kind: 'custom', amount_minor: q.amount,
  currency: 'NGN', breakdown: {}, message: 'Service and gas top-up for 2 split units. Parts extra only if you agree.', status: 'sent', created_at: at,
  rating: q.rating, rating_count: q.count, response_time_minutes: q.minutes, recommended: q.recommended, slot_label: q.slot,
}));
const PRICE = QUOTES[0].amount_minor;
const request = (status, extra = {}) => ({
  id: REQUEST, request_ref: 'ASK-2041', category_slug: 'home-care', area_slug: 'lekki-phase-1', status, created_at: at, updated_at: at,
  need_payload: { title: 'AC repair, 2 units', description: 'Both split units are blowing warm air.' }, quotes: QUOTES, offers: [], booking: null, inspection_booking: null, ...extra,
});

const SHOTS = {
  offers: {
    path: `/app/request/open/?id=${REQUEST}`,
    expect: 'Example Cool Air Services',
    answers: { buyer_get_request: request('quoted') },
    async act(page) {
      await toTop(page, page.getByText('Sort by').first(), 24);
    },
  },
  'checkout-staged': {
    path: `/app/request/open/?id=${REQUEST}`,
    answers: {
      get_request_booking_id: BOOKING,
      buyer_get_request: request('booked'),
      get_booking_plan: { booking_id: BOOKING, current_stage: 'awaiting_payment', state_version: 1, support_id: 'BK-2041', caller_role: 'buyer', job_price_minor: PRICE,
        stages: [{ key: 'accepted', status: 'done', at }, { key: 'payment', status: 'current' }], next_action: { key: 'pay_service', purpose: 'service_payment', amount_minor: PRICE }, change_requests: [], timeline: [] },
      buyer_payment_check: (args) => {
        const pct = Number(args.p_start_pct ?? 0);
        return { price_minor: PRICE, vat_minor: 0, processing_fee_minor: 99_000, total_minor: PRICE + 99_000, split: { max_pct: 100, start_pct: pct, fee_minor: 0, fee_vat_minor: 0 } };
      },
      payment_mode_public: { sandbox: false },
    },
    async act(page) {
      await page.getByRole('button', { name: /^Pay/ }).first().click({ timeout: 25_000 });
      const sheet = page.getByRole('dialog');
      await sheet.getByRole('switch').check();
      await sheet.getByRole('textbox').fill('60');
      await page.waitForTimeout(600);
    },
  },
  booked: {
    path: `/app/request/open/?id=${REQUEST}`,
    expect: 'BK-2041',
    answers: {
      get_request_booking_id: BOOKING,
      buyer_get_request: request('booked', {
        lifecycle: 'BOOKED',
        booking: { id: BOOKING, quote_id: 'q1', vendor_profile_id: 'vp-q1', vendor_name: QUOTES[0].vendor_name, status: 'paid', total_minor: PRICE, slot_label: 'Saturday, 10am', created_at: at },
      }),
      get_booking_plan: { booking_id: BOOKING, current_stage: 'service', state_version: 1, support_id: 'BK-2041', caller_role: 'buyer', job_price_minor: PRICE,
        stages: [...['request_sent', 'quotes', 'vendor_chosen', 'pay'].map((key) => ({ key, status: 'done', at })), { key: 'service', status: 'current' }, { key: 'done', status: 'upcoming' }],
        next_action: null, change_requests: [], timeline: [{ id: 'e1', event_key: 'fixed_price_accepted', actor_role: 'buyer', at }] },
    },
  },
  ask: {
    path: '/app/',
    expect: 'Demo',
    answers: { buyer_list_requests: [] },
    async act(page) {
      await page.getByPlaceholder('Try AC repair or braids').fill('AC repair');
      await page.getByText('Search results').first().waitFor({ timeout: 15_000 });
      await page.waitForTimeout(1500);
      if (await page.getByText('No matches').count()) throw new Error('the search found nothing');
    },
  },
  chat: {
    path: `/app/chat/open/?id=${CHAT}`,
    expect: 'Yes, 10am works for me',
    answers: {
      hub_list_conversations: [{ id: CHAT, kind: 'buyer_vendor', status: 'open', request_id: REQUEST, category_slug: 'home-care', request_ref: 'ASK-2041', counterpart_name: QUOTES[0].vendor_name, vendor_profile_id: 'vp-q1', last_body: 'Yes, 10am works', last_at: at, unread_count: 0, my_role: 'buyer' }],
      conversation_get_page: { more: false, messages: [
        ['buyer', 'Both units are blowing warm air. Can you come on Saturday?'],
        ['vendor', 'Good morning. Yes, 10am works for me.'],
        ['vendor', 'The price covers service and a gas top-up for the two units.'],
        ['buyer', 'And if a part is bad?'],
        ['vendor', 'I will show you first. You agree the price before I change anything.'],
      ].map(([sender_role, body], k) => ({ id: `m${k + 1}`, seq: k + 1, sender_role, body, filtered: false, channel: 'in_app', created_at: new Date(Date.parse(at) + k * 240_000).toISOString(), photos: [] })) },
    },
  },
  'vendor-lead': {
    path: '/vendor/leads/',
    expect: 'AC repair, 2 units',
    vendor: true,
    answers: {
      vendor_list_leads: [
        ['AC repair, 2 units', 'Both split units are blowing warm air.'],
        ['AC service, 1 unit', 'Yearly service for one split unit.'],
      ].map(([title, summary], k) => ({ id: `5555555${k}-5555-4555-8555-555555555555`, lead_ref: `LD-204${k + 1}`, status: 'sent', request_id: REQUEST, payload: { title, summary }, expires_at: new Date(Date.now() + 20 * 3_600_000).toISOString(), created_at: at, category_slug: 'home-care', area_slug: 'lekki-phase-1' })),
    },
  },
};

function fakeAnswers(page, { answers, vendor = false }, asked) {
  const far = Math.floor(Date.now() / 1000) + 86_400;
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const user = { id: USER, aud: 'authenticated', role: 'authenticated', email: 'demo@example.test', app_metadata: {}, user_metadata: {}, created_at: at };
  const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: USER, role: 'authenticated', aal: 'aal1', exp: far })}.sig`;
  const session = { access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 86_400, expires_at: far, user };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  return Promise.all([
    page.addInitScript((value) => window.localStorage.setItem('sb-127-auth-token', value), JSON.stringify(session)),
    page.route(`${FAKE}/**`, async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
      const path = new URL(req.url()).pathname;
      const json = (body) => route.fulfill({ status: 200, headers: cors, json: body });
      const fn = path.match(/^\/(?:rest\/v1\/rpc|functions\/v1)\/([^/]+)/)?.[1];
      if (fn) {
        asked.set(fn, (asked.get(fn) ?? 0) + 1);
        // The demo account has passed its second step on this device.
        const a = fn === 'account-security' ? { ok: true, second_step_ok: true, has_password: true, need: null } : answers[fn];
        return json(typeof a === 'function' ? a(req.postDataJSON() ?? {}) : (a ?? null));
      }
      if (path === '/auth/v1/user') return json(user);
      if (path === '/auth/v1/token') return json(session);
      const one = req.headers().accept?.includes('vnd.pgrst.object');
      if (path === '/rest/v1/profiles') {
        const row = { id: USER, display_name: 'Demo Buyer', phone_e164: '+2348000000000', phone_verified_at: at, avatar_url: null, deletion_requested_at: null };
        return json(one ? row : [row]);
      }
      if (vendor && path === '/rest/v1/user_roles') return json([{ role: 'buyer', status: 'active', verified_tier: null }, { role: 'vendor', status: 'active', verified_tier: 'id' }]);
      if (vendor && path === '/rest/v1/user_settings') return json(one ? { last_mode: 'vendor' } : [{ last_mode: 'vendor' }]);
      if (vendor && path === '/rest/v1/vendor_profiles') return json(one ? VENDOR_ROW : [VENDOR_ROW]);
      return json(one ? null : []);
    }),
    page.routeWebSocket(/127\.0\.0\.1:54399\/realtime/, (socket) => {
      socket.onMessage((raw) => {
        const [joinRef, ref, topic, event] = JSON.parse(String(raw));
        socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: event === 'phx_join' ? { postgres_changes: [] } : {} }]));
      });
    }),
  ]);
}

async function waitFor(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${url} did not answer in time`);
}

const server = process.env.SHOTS_BASE ? null : spawn(process.execPath, [join(web, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--port', String(PORT)], {
  cwd: web,
  stdio: 'ignore',
  env: { ...process.env, ASKALERT_E2E: '1', NEXT_PUBLIC_USE_SUPABASE: 'true', USE_SUPABASE: 'true', NEXT_PUBLIC_SUPABASE_URL: FAKE, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'demo-anon-key' },
});
const base = process.env.SHOTS_BASE ?? BASE;
const made = [];
try {
  await waitFor(`${base}/offline/`, 300_000);
  mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  // Three at a time: quick, and light enough for a small computer.
  const queue = Object.entries(SHOTS);
  const make = async (name, shot) => {
    const asked = new Map();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', colorScheme: 'light' });
    const page = await context.newPage();
    try {
      await fakeAnswers(page, shot, asked);
      await page.goto(`${base}${shot.path}`, { waitUntil: 'load', timeout: 180_000 });
      // The reminder to set up a second step shows only on accounts without one; it is left out of the pictures.
      await page.addStyleTag({ content: '[role="status"]:has(a[href*="#two-factor"]) { display: none !important; }' });
      // A screen that is not the one meant (a sign-in step, an error) is never saved.
      if (shot.expect) await page.getByText(shot.expect).first().waitFor({ timeout: 25_000 });
      if (shot.act) await shot.act(page);
      await page.waitForTimeout(1200);
      const png = await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', timeout: 60_000 });
      const files = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const encode = (w) => {
          const c = document.createElement('canvas');
          c.width = w;
          c.height = Math.round((img.height / img.width) * w);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          return c.toDataURL('image/webp', 0.78).split(',')[1];
        };
        return { big: encode(780), small: encode(390) };
      }, png.toString('base64'));
      writeFileSync(join(outDir, `${name}-780.webp`), Buffer.from(files.big, 'base64'));
      writeFileSync(join(outDir, `${name}-390.webp`), Buffer.from(files.small, 'base64'));
      made.push(name);
      console.log(`made ${name}`);
    } catch (error) {
      console.log(`skipped ${name}: ${String(error).split('\n')[0]}`);
      if (process.env.SHOTS_DEBUG) {
        console.log(name, page.url(), JSON.stringify([...asked]));
        console.log(await page.evaluate(() => document.body.innerText.slice(0, 500)).catch(() => 'no text'));
        await page.screenshot({ path: join(process.env.SHOTS_DEBUG, `${name}-failed.png`), timeout: 10_000 }).catch(() => undefined);
      }
    } finally {
      await context.close();
    }
  };
  await Promise.all([0, 1, 2].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await make(...next);
  }));
  made.sort((a, b) => Object.keys(SHOTS).indexOf(a) - Object.keys(SHOTS).indexOf(b));
  await browser.close();
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify({ shots: made }, null, 2)}\n`);
  console.log(`manifest: ${made.join(', ') || 'none'}`);
} finally {
  server?.kill();
}
