#!/usr/bin/env node
/**
 * Prompt 121 E2E: Flutterwave Standard checkout walkthrough (TEST keys).
 * Loads FLW_SECRET_KEY_TEST (or FLW_SECRET_KEY) from repo-root .env.local.
 * Does NOT print secrets or buyer PII.
 *
 * Usage (from repo root):
 *   node scripts/flw-sandbox-e2e.mjs
 *   node scripts/flw-sandbox-e2e.mjs --verify <flw_transaction_id>
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvLocal() {
  const file = path.join(root, '.env.local');
  if (!existsSync(file)) throw new Error('.env.local not found at repo root.');
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    env[t.slice(0, eq)] = t.slice(eq + 1).replace(/^["']|["']$/g, '');
  }
  return env;
}

function maskKey(key) {
  if (!key) return '(missing)';
  if (key.length < 12) return '***';
  return `${key.slice(0, 12)}…${key.slice(-4)}`;
}

function printTestCards() {
  console.log('\n── Flutterwave TEST cards ──────────────────────────────────────');
  console.log('  Mastercard (PIN flow)');
  console.log('    Number  : 5531 8866 5214 2950');
  console.log('    Expiry  : 09/32   CVV: 564   PIN: 3310   OTP: 12345');
  console.log('  Visa (direct)');
  console.log('    Number  : 4187 4274 1556 4246');
  console.log('    Expiry  : 09/23   CVV: 828');
  console.log('  Verve (OTP)');
  console.log('    Number  : 5061 4600 0000 0000 014');
  console.log('    Expiry  : 01/25   CVV: 234   OTP: 123456');
  console.log('────────────────────────────────────────────────────────────────\n');
}

async function createCheckout(secretKey) {
  const txRef = `aa_e2e_${Date.now()}`;
  const amountNaira = 500; // ₦500 test

  console.log('Step 1 — Create Flutterwave Standard hosted checkout');
  console.log(`  key     : ${maskKey(secretKey)}`);
  console.log(`  tx_ref  : ${txRef}`);
  console.log(`  amount  : ₦${amountNaira.toLocaleString('en-NG')}`);

  const res = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tx_ref: txRef,
      amount: amountNaira,
      currency: 'NGN',
      redirect_url: 'https://staging.askalert.ng/app/payment/return/?payment=sandbox_test',
      customer: { email: 'e2e@askalert.test', name: 'AskAlert user' },
      customizations: {
        title: 'AskAlert',
        description: 'Prompt 121 E2E test payment',
      },
      meta: { purpose: 'booking_fee', payment_id: 'sandbox_test', sandbox: true },
    }),
  });

  const body = await res.json();
  if (!res.ok || body.status !== 'success') {
    console.error('  ✗ Checkout creation failed:', body?.message ?? res.status);
    process.exit(1);
  }
  console.log(`\n  ✓ Checkout URL:\n    ${body.data.link}`);
  console.log(`\n  Open the URL above in a browser.`);
  console.log(`  Use a TEST card to pay, then return to the redirect_url.`);
  console.log(`\n  After paying, re-run with:\n    node scripts/flw-sandbox-e2e.mjs --verify <flw_transaction_id>`);
  console.log(`  (The transaction ID appears in the Flutterwave TEST dashboard.)`);
  return txRef;
}

async function verifyTransaction(secretKey, flwId) {
  console.log(`\nStep 2 — Re-verify transaction ${flwId}`);
  const res = await fetch(`https://api.flutterwave.com/v3/transactions/${flwId}/verify`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  const body = await res.json();
  if (!res.ok || body.status !== 'success') {
    console.error('  ✗ Verify failed:', body?.message ?? res.status);
    process.exit(1);
  }
  const d = body.data;
  console.log(`  status   : ${d.status}`);
  console.log(`  tx_ref   : ${d.tx_ref}`);
  console.log(`  amount   : ${d.currency} ${d.amount}`);
  if (d.status === 'successful') {
    console.log('\n  ✓ Payment verified — in production this triggers apply_payment.');
  } else {
    console.log('\n  ⚠ Payment not yet successful — check the TEST dashboard.');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const verifyIdx = args.indexOf('--verify');
  const flwId = verifyIdx !== -1 ? args[verifyIdx + 1] : null;

  const env = loadEnvLocal();
  const secretKey = (env.FLW_SECRET_KEY_TEST || env.FLW_SECRET_KEY || '').trim();

  if (!secretKey) {
    console.error('Set FLW_SECRET_KEY_TEST (or FLW_SECRET_KEY) in .env.local');
    process.exit(1);
  }
  if (!secretKey.includes('TEST')) {
    console.error('Key must be a TEST key (contains TEST). Never run E2E with live keys.');
    process.exit(1);
  }

  printTestCards();

  if (flwId) {
    await verifyTransaction(secretKey, flwId);
  } else {
    await createCheckout(secretKey);
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
