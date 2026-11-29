#!/usr/bin/env node
/**
 * Prompt 48 sandbox check: refund a successful Flutterwave TEST transaction.
 *
 * Usage (from repo root):
 *   node scripts/flutterwave-sandbox-refund.mjs
 *   node scripts/flutterwave-sandbox-refund.mjs --txn=10643330
 *   node scripts/flutterwave-sandbox-refund.mjs --tx-ref=aa_sandbox_1795950779439
 *
 * Env (optional):
 *   FLW_REFUND_TXN_ID=10643330
 *   FLW_REFUND_TX_REF=aa_sandbox_…
 *   FLW_REFUND_AMOUNT_MAJOR=100   # partial refund in Naira major units; omit for full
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

function argValue(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => item.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function maskKey(key) {
  if (!key) return '(missing)';
  if (key.length < 12) return '***';
  return `${key.slice(0, 12)}…${key.slice(-4)}`;
}

async function flwRequest(secretKey, baseUrl, method, pathname, body) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  return { response, payload };
}

async function main() {
  const env = loadEnvLocal();
  const secretKey = env.FLW_SECRET_KEY?.trim();
  const baseUrl = (env.FLW_BASE_URL || 'https://api.flutterwave.com/v3').replace(/\/+$/, '');

  if (!secretKey || !secretKey.includes('TEST')) {
    throw new Error('FLW_SECRET_KEY must be a TEST key (contains TEST).');
  }

  let txnId = argValue('txn') || env.FLW_REFUND_TXN_ID?.trim();
  const txRef = argValue('tx-ref') || env.FLW_REFUND_TX_REF?.trim();
  const amountMajorRaw = argValue('amount') || env.FLW_REFUND_AMOUNT_MAJOR?.trim();

  console.log('Flutterwave sandbox refund');
  console.log(`- secret key: ${maskKey(secretKey)}`);

  if (!txnId && txRef) {
    console.log(`- resolving tx_ref: ${txRef}`);
    const { response, payload } = await flwRequest(
      secretKey,
      baseUrl,
      'GET',
      `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`,
    );
    if (!response.ok || payload.status !== 'success' || !payload.data?.id) {
      console.error('Verify-by-reference failed:', payload?.message || response.status);
      console.error(JSON.stringify(payload, null, 2));
      process.exit(1);
    }
    txnId = String(payload.data.id);
    console.log(`- resolved status: ${payload.data.status}`);
    console.log(`- amount: ${payload.data.amount} ${payload.data.currency}`);
  }

  if (!txnId) {
    throw new Error(
      'Provide --txn=<id> or --tx-ref=<ref> (or FLW_REFUND_TXN_ID / FLW_REFUND_TX_REF).',
    );
  }

  console.log(`- provider txn id: ${txnId}`);

  const body = {
    comments: 'AskAlert Prompt 48 sandbox refund',
  };
  if (amountMajorRaw) {
    const amountMajor = Number(amountMajorRaw);
    if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
      throw new Error('Refund amount must be a positive number in major units.');
    }
    body.amount = amountMajor;
    console.log(`- partial refund: ₦${amountMajor.toLocaleString('en-NG')}`);
  } else {
    console.log('- refund: full (no amount override)');
  }

  const { response, payload } = await flwRequest(
    secretKey,
    baseUrl,
    'POST',
    `/transactions/${encodeURIComponent(txnId)}/refund`,
    body,
  );

  if (!response.ok || payload.status !== 'success') {
    console.error('Refund failed:', payload?.message || response.status);
    console.error(JSON.stringify(payload, null, 2));
    process.exit(1);
  }

  console.log('\nRefund accepted:');
  console.log(`- refund id: ${payload.data?.id}`);
  console.log(`- status: ${payload.data?.status}`);
  console.log(`- amount_refunded: ${payload.data?.amount_refunded}`);
  console.log('\nCheck Flutterwave Dashboard → Transactions (Test) for the refund row.');
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
