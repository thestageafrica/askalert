#!/usr/bin/env node
/**
 * Prompt 48 sandbox check: create a Flutterwave hosted checkout link (TEST keys).
 * Loads FLW_SECRET_KEY from repo-root .env.local. Does not print the secret.
 *
 * Usage (from repo root):
 *   node scripts/flutterwave-sandbox-checkout.mjs
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvLocal() {
  const file = path.join(root, '.env.local');
  if (!existsSync(file)) {
    throw new Error('.env.local not found at repo root.');
  }
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return env;
}

function maskKey(key) {
  if (!key) return '(missing)';
  if (key.length < 12) return '***';
  return `${key.slice(0, 12)}…${key.slice(-4)}`;
}

async function main() {
  const env = loadEnvLocal();
  const secretKey = env.FLW_SECRET_KEY?.trim();
  const publicKey = env.FLW_PUBLIC_KEY?.trim();
  const baseUrl = (env.FLW_BASE_URL || 'https://api.flutterwave.com/v3').replace(/\/+$/, '');

  if (!secretKey || !secretKey.includes('TEST')) {
    throw new Error('FLW_SECRET_KEY must be a TEST key (contains TEST).');
  }

  const txRef = `aa_sandbox_${Date.now()}`;
  const amountMajor = 1000; // ₦1,000 — Flutterwave v3 major units
  const redirectUrl = 'https://www.askalert.com/app/';

  console.log('Flutterwave sandbox checkout');
  console.log(`- public key: ${maskKey(publicKey)}`);
  console.log(`- secret key: ${maskKey(secretKey)}`);
  console.log(`- amount: ₦${amountMajor.toLocaleString('en-NG')}`);
  console.log(`- tx_ref: ${txRef}`);

  const response = await fetch(`${baseUrl}/payments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      amount: amountMajor,
      tx_ref: txRef,
      currency: 'NGN',
      redirect_url: redirectUrl,
      customer: {
        email: 'sandbox.buyer@askalert.test',
        name: 'AskAlert Sandbox Buyer',
        phone_number: '08000000000',
      },
      customizations: {
        title: 'AskAlert sandbox',
        description: 'Prompt 48 end-to-end test payment',
      },
      meta: {
        purpose: 'sandbox_e2e',
        tx_ref: txRef,
      },
    }),
  });

  const payload = await response.json();
  if (!response.ok || payload.status !== 'success' || !payload.data?.link) {
    console.error('Checkout failed:', payload?.message || response.status);
    console.error(JSON.stringify(payload, null, 2));
    process.exit(1);
  }

  console.log('\nCheckout link (open in browser, Test mode):');
  console.log(payload.data.link);
  console.log('\nPay with Flutterwave TEST card:');
  console.log('  Mastercard PIN: 5531886652142950');
  console.log('  Expiry: 09/32  CVV: 564  PIN: 3310  OTP: 12345');
  console.log('\nAfter pay:');
  console.log('  1) You should land on askalert.com/app/');
  console.log('  2) Flutterwave dashboard → Transactions (Test) should show successful');
  console.log('  3) Webhook should hit Worker /flutterwave → ingest-webhook');
  console.log(`\nSave this tx_ref for verify: ${txRef}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
