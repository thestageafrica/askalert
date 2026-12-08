# Payments setup — Flutterwave

This document explains how to wire up Flutterwave test keys so the AskAlert checkout flow works end to end. **Never commit real key values** — set them only via the CLI or the dashboard as described below.

---

## 1. Credentials inventory

| Secret name | Reads from | Where to set | Purpose |
|---|---|---|---|
| `FLW_SECRET_KEY` | `initiate-payment` Edge Function, `process-jobs` Edge Function | Supabase Edge Function secrets | Live secret key for production. Prefix: `FLWSECK-` |
| `FLW_SECRET_KEY_TEST` | `initiate-payment` Edge Function (sandbox mode), `process-jobs` | Supabase Edge Function secrets | Test secret key for sandbox. Prefix: `FLWSECK_TEST-` |
| `FLW_SECRET_HASH` | `edge-webhooks` Cloudflare Worker | Cloudflare Worker secrets | Webhook signature verification |
| `FLW_PUBLIC_KEY` | `packages/payments` (optional, not in web app UI) | Frontend `.env.local` | Only needed if you use the inline SDK |

The `initiate-payment` function picks the key this way:
- `sandbox = true` → reads `FLW_SECRET_KEY_TEST`, falls back to `FLW_SECRET_KEY`
- `sandbox = false` → reads `FLW_SECRET_KEY` only

---

## 2. Getting test keys from the Flutterwave dashboard

1. Log in to [app.flutterwave.com](https://app.flutterwave.com).
2. Click the **Test mode** toggle in the top-right to switch to test mode (the banner turns yellow).
3. Go to **Settings → API keys**.
4. Copy the **Secret key** (starts with `FLWSECK_TEST-`). **Do not copy the Public key to secrets.**
5. Copy the **Secret hash** from **Settings → Webhooks** (you set this yourself — use a long random string).

---

## 3. Setting secrets in Supabase

### Via CLI (recommended)
```bash
# From repo root — replace <value> with your actual key (no quotes needed)
supabase secrets set FLW_SECRET_KEY_TEST=<value>
supabase secrets set FLW_SECRET_KEY=<value>          # only for production

# Verify names are set (values are never shown):
supabase secrets list
```

### Via Supabase dashboard
1. Open [supabase.com/dashboard](https://supabase.com/dashboard) → your project.
2. Go to **Edge Functions → Secrets**.
3. Click **Add new secret**.
4. Name: `FLW_SECRET_KEY_TEST`, Value: your test key.
5. Repeat for `FLW_SECRET_KEY` when going live.

After setting secrets, **redeploy** the affected Edge Functions:
```bash
supabase functions deploy initiate-payment
supabase functions deploy process-jobs
```

---

## 4. Setting the webhook secret in the Cloudflare Worker

```bash
# From apps/edge-webhooks:
wrangler secret put FLW_SECRET_HASH
# Type (or paste) the secret hash value when prompted. It is never echoed.
```

---

## 5. Setting the webhook URL in the Flutterwave dashboard

1. Go to **Settings → Webhooks** in the Flutterwave dashboard (Test mode).
2. Set the webhook URL to your Cloudflare Worker URL, e.g.:
   ```
   https://edge-webhooks.<your-subdomain>.workers.dev/flutterwave
   ```
3. Set the **Secret hash** to the same value you used for `FLW_SECRET_HASH`.
4. Enable the event types: `charge.completed`, `charge.failed`, `transfer.completed`, `transfer.failed`.

---

## 6. Sandbox test card details

Use these in the Flutterwave hosted checkout (Test mode only):

| Card type | Number | Expiry | CVV | PIN | OTP |
|---|---|---|---|---|---|
| Mastercard (PIN) | 5531 8866 5214 2950 | 09/32 | 564 | 3310 | 12345 |
| Visa (direct) | 4187 4274 1556 4246 | 09/23 | 828 | — | — |
| Verve (OTP) | 5061 4600 0000 0000 014 | 01/25 | 234 | — | 123456 |

---

## 7. Mode / sandbox switch

The sandbox toggle lives in **Admin → Provider settings** (the **Sandbox on/off** button saves to `payment_provider_settings.sandbox`).

- **Sandbox on** → test keys required, Flutterwave test mode, no real money moves.
- **Sandbox off** → live key required (`FLWSECK-` prefix), real money moves.

A mode/key mismatch (sandbox off but test key, or vice versa) is flagged in the **Payments health** card in Admin → Provider settings.

---

## 8. Verifying setup

After setting secrets, go to **Admin → Provider settings** and click **Run check** in the Payments health card. All four items should turn green:

- FLW secret key present
- Key mode matches sandbox setting
- FLW webhook hash present
- Flutterwave API reachable (HTTP 200)

Or run the CLI script:
```bash
node scripts/flw-sandbox-e2e.mjs
```

---

## 9. What each error code means

| Error code | Cause | Fix |
|---|---|---|
| `payments_not_configured` | Edge Function has no FLW key | Add `FLW_SECRET_KEY_TEST` in Supabase secrets |
| `flw_checkout_creation_failed` | FLW API rejected the request | Check key validity in FLW dashboard; check amount/currency |
| `payment_not_pending` | Payment row already paid or failed | Reload the page; start a new checkout |
| `invalid_kind` | Unknown purchase kind passed to RPC | Bug — should not reach production after p121 fix |
