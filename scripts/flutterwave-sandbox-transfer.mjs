#!/usr/bin/env node
/**
 * Prompt 48 sandbox check: Flutterwave TEST transfer (payout) to a test bank account.
 *
 * Usage (from repo root):
 *   node scripts/flutterwave-sandbox-transfer.mjs
 *
 * Optional env:
 *   FLW_TRANSFER_BANK=044
 *   FLW_TRANSFER_ACCOUNT=0690000031
 *   FLW_TRANSFER_AMOUNT_MAJOR=100
 *   FLW_TRANSFER_NAME=AskAlert Sandbox Vendor
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Flutterwave TEST Access Bank account */
const DEFAULT_BANK = '044';
const DEFAULT_ACCOUNT = '0690000031';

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

function maskAccount(accountNumber) {
  const digits = String(accountNumber).replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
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
  const bank = (env.FLW_TRANSFER_BANK || DEFAULT_BANK).trim();
  const account = (env.FLW_TRANSFER_ACCOUNT || DEFAULT_ACCOUNT).trim();
  const amountMajor = Number(env.FLW_TRANSFER_AMOUNT_MAJOR || '100');
  const beneficiaryName = (env.FLW_TRANSFER_NAME || 'AskAlert Sandbox Vendor').trim();

  if (!secretKey || !secretKey.includes('TEST')) {
    throw new Error('FLW_SECRET_KEY must be a TEST key (contains TEST).');
  }
  if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
    throw new Error('FLW_TRANSFER_AMOUNT_MAJOR must be a positive number.');
  }

  const reference = `aa_payout_${Date.now()}`;

  console.log('Flutterwave sandbox transfer (payout)');
  console.log(`- secret key: ${maskKey(secretKey)}`);
  console.log(`- bank: ${bank}`);
  console.log(`- account: ${maskAccount(account)}`);
  console.log(`- amount: ₦${amountMajor.toLocaleString('en-NG')}`);
  console.log(`- reference: ${reference}`);

  const resolve = await flwRequest(secretKey, baseUrl, 'POST', '/accounts/resolve', {
    account_bank: bank,
    account_number: account,
  });
  if (resolve.response.ok && resolve.payload.status === 'success') {
    console.log(`- resolved name: ${resolve.payload.data?.account_name ?? '(unknown)'}`);
  } else {
    console.log('- resolve skipped/failed; continuing with configured beneficiary name');
  }

  const balances = await flwRequest(secretKey, baseUrl, 'GET', '/balances');
  if (balances.response.ok && balances.payload.status === 'success') {
    const rows = Array.isArray(balances.payload.data) ? balances.payload.data : [];
    const ngn = rows.find((row) => String(row.currency).toUpperCase() === 'NGN');
    if (ngn) {
      console.log(
        `- NGN available: ${ngn.available_balance} (ledger ${ngn.ledger_balance})`,
      );
    }
  }

  const { response, payload } = await flwRequest(secretKey, baseUrl, 'POST', '/transfers', {
    account_bank: bank,
    account_number: account,
    amount: amountMajor,
    currency: 'NGN',
    narration: 'AskAlert Prompt 48 sandbox payout',
    reference,
    beneficiary_name: beneficiaryName,
  });

  if (!response.ok || payload.status !== 'success') {
    console.error('Transfer failed:', payload?.message || response.status);
    console.error(JSON.stringify(payload, null, 2));
    process.exit(1);
  }

  console.log('\nTransfer created:');
  console.log(`- transfer id: ${payload.data?.id}`);
  console.log(`- status: ${payload.data?.status}`);
  console.log(`- reference: ${payload.data?.reference ?? reference}`);
  console.log(`- amount: ${payload.data?.amount} ${payload.data?.currency}`);
  console.log('\nCheck Flutterwave Dashboard → Transfers (Test).');
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
