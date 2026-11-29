#!/usr/bin/env node
/**
 * Prompt 48 sandbox check: DIRECT_SPLIT checkout (vendor subaccount + commission).
 * Loads FLW_* from repo-root .env.local. Does not print secrets.
 *
 * Usage (from repo root):
 *   node scripts/flutterwave-sandbox-direct-split.mjs
 *
 * Optional env:
 *   FLW_VENDOR_SUBACCOUNT=RS_…   — reuse an existing TEST subaccount
 *   FLW_SPLIT_COMMISSION_PCT=10  — AskAlert commission percent (default 10)
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Flutterwave TEST account — Access Bank / 0690000031 */
const TEST_BANK = '044';
const TEST_ACCOUNT = '0690000031';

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

async function ensureSubaccount(secretKey, baseUrl, existingId) {
  if (existingId && /^RS_/i.test(existingId)) {
    return { subaccountId: existingId, created: false };
  }

  const { response, payload } = await flwRequest(secretKey, baseUrl, 'POST', '/subaccounts', {
    account_bank: TEST_BANK,
    account_number: TEST_ACCOUNT,
    business_name: 'AskAlert Sandbox Vendor',
    country: 'NG',
    split_type: 'percentage',
    // Default: AskAlert keeps 10%; overridden per payment with flat_subaccount.
    split_value: 0.1,
    business_mobile: '08000000000',
    business_email: 'sandbox.vendor@askalert.test',
  });

  if (!response.ok || payload.status !== 'success' || !payload.data?.subaccount_id) {
    console.error('Create subaccount failed:', payload?.message || response.status);
    console.error(JSON.stringify(payload, null, 2));
    process.exit(1);
  }

  return {
    subaccountId: payload.data.subaccount_id,
    created: true,
    accountMasked: maskAccount(payload.data.account_number ?? TEST_ACCOUNT),
    bankName: payload.data.bank_name ?? null,
  };
}

function buildSplit({
  totalMinor,
  commissionPct,
  vendorSubaccountId,
  txRef,
  redirectUrl,
}) {
  const commissionMinor = Math.floor((totalMinor * commissionPct) / 100);
  const vendorShareMinor = totalMinor - commissionMinor;
  if (vendorShareMinor <= 0) {
    throw new Error('Commission leaves nothing for the vendor.');
  }
  return {
    totalMinor,
    commissionMinor,
    vendorShareMinor,
    checkoutBody: {
      amount: totalMinor / 100,
      tx_ref: txRef,
      currency: 'NGN',
      redirect_url: redirectUrl,
      customer: {
        email: 'sandbox.buyer@askalert.test',
        name: 'AskAlert Sandbox Buyer',
        phone_number: '08000000000',
      },
      customizations: {
        title: 'AskAlert DIRECT_SPLIT sandbox',
        description: 'Prompt 48 split payment test',
      },
      meta: {
        mode: 'DIRECT_SPLIT',
        purpose: 'sandbox_direct_split',
        tx_ref: txRef,
        commission_pct: String(commissionPct),
        commission_minor: String(commissionMinor),
        vendor_share_minor: String(vendorShareMinor),
      },
      subaccounts: [
        {
          id: vendorSubaccountId,
          transaction_charge_type: 'flat_subaccount',
          transaction_charge: vendorShareMinor / 100,
        },
      ],
    },
  };
}

async function main() {
  const env = loadEnvLocal();
  const secretKey = env.FLW_SECRET_KEY?.trim();
  const publicKey = env.FLW_PUBLIC_KEY?.trim();
  const baseUrl = (env.FLW_BASE_URL || 'https://api.flutterwave.com/v3').replace(/\/+$/, '');
  const commissionPct = Number(env.FLW_SPLIT_COMMISSION_PCT || '10');
  const existingSubaccount = env.FLW_VENDOR_SUBACCOUNT?.trim();

  if (!secretKey || !secretKey.includes('TEST')) {
    throw new Error('FLW_SECRET_KEY must be a TEST key (contains TEST).');
  }
  if (!Number.isFinite(commissionPct) || commissionPct < 0 || commissionPct >= 100) {
    throw new Error('FLW_SPLIT_COMMISSION_PCT must be between 0 and 100 (exclusive of 100).');
  }

  const totalMinor = 100_000; // ₦1,000
  const txRef = `aa_split_${Date.now()}`;
  const redirectUrl = 'https://www.askalert.com/app/';

  console.log('Flutterwave sandbox DIRECT_SPLIT');
  console.log(`- public key: ${maskKey(publicKey)}`);
  console.log(`- secret key: ${maskKey(secretKey)}`);
  console.log(`- amount: ₦${(totalMinor / 100).toLocaleString('en-NG')}`);
  console.log(`- commission: ${commissionPct}%`);

  const sub = await ensureSubaccount(secretKey, baseUrl, existingSubaccount);
  console.log(`- vendor subaccount: ${sub.subaccountId}${sub.created ? ' (created)' : ' (reused)'}`);
  if (sub.accountMasked) {
    console.log(`- vendor account: ${sub.accountMasked}${sub.bankName ? ` · ${sub.bankName}` : ''}`);
  }

  const split = buildSplit({
    totalMinor,
    commissionPct,
    vendorSubaccountId: sub.subaccountId,
    txRef,
    redirectUrl,
  });

  console.log(`- AskAlert keeps: ₦${(split.commissionMinor / 100).toLocaleString('en-NG')} (${split.commissionMinor} kobo)`);
  console.log(`- Vendor share: ₦${(split.vendorShareMinor / 100).toLocaleString('en-NG')} (${split.vendorShareMinor} kobo)`);
  console.log(`- tx_ref: ${txRef}`);

  const { response, payload } = await flwRequest(
    secretKey,
    baseUrl,
    'POST',
    '/payments',
    split.checkoutBody,
  );

  if (!response.ok || payload.status !== 'success' || !payload.data?.link) {
    console.error('Checkout failed:', payload?.message || response.status);
    console.error(JSON.stringify(payload, null, 2));
    process.exit(1);
  }

  console.log('\nCheckout link (open in browser, Test mode):');
  console.log(payload.data.link);
  console.log('\nPay with Flutterwave TEST card or Mock Bank Transfer.');
  console.log('  Mastercard PIN: 5531886652142950');
  console.log('  Expiry: 09/32  CVV: 564  PIN: 3310  OTP: 12345');
  console.log('\nAfter pay:');
  console.log('  1) Redirect lands on askalert.com/app/');
  console.log('  2) Dashboard → Transactions (Test) should show successful');
  console.log('  3) Settlement split: vendor subaccount gets the flat share');
  console.log(`\nSave for verify / refund / payout:`);
  console.log(`  tx_ref=${txRef}`);
  console.log(`  subaccount=${sub.subaccountId}`);
  if (sub.created) {
    console.log(`\nTip: set FLW_VENDOR_SUBACCOUNT=${sub.subaccountId} in .env.local to reuse.`);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
