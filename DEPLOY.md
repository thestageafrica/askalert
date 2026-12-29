# Deploy AskAlert (Phase 1) — Cloudflare Pages

AskAlert is a pnpm + Turborepo monorepo. Production uses **two Cloudflare Pages projects** from the same Git repository as **static exports** (`next export` / `output: 'export'`). There is no Node server at runtime.

| Project | Root Directory | Build command | Output directory |
| --- | --- | --- | --- |
| Web | `apps/web` | `cd ../.. && pnpm install && pnpm turbo run build --filter=@askalert/web` | `out` |
| Admin | `apps/admin` | `cd ../.. && pnpm install && pnpm turbo run build --filter=@askalert/admin` | `out` |

Framework preset: **None** (or static assets). Cloudflare serves the `out/` folder.

## Escrow layer (Prompt 38) + Flutterwave (Prompt 48)

AskAlert never holds customer funds. Direct payments use Flutterwave (`FlutterwaveDirectProvider`). Escrow-style modes use a swappable `EscrowProvider` registry; Flutterwave strategies (`native`, `ledger_hold`) stay **off** until written confirmation and a legal opinion are on file.

| Variable | Default | Notes |
| --- | --- | --- |
| `ESCROW_ENABLED` / `NEXT_PUBLIC_ESCROW_ENABLED` | `false` | Master switch. Off in production until a partner is live. |
| `ESCROW_LIVE` | unset/false | When unset, sandbox mode (SANDBOX banners). |
| `ESCROW_PROVIDER` | `mock` | `mock`, `flutterwave`, or `partner`. |
| `FLW_PUBLIC_KEY` / `FLW_SECRET_KEY` | — | Server-only TEST keys in sandbox. Never commit. |
| `FLW_SECRET_HASH` | — | Dashboard secret hash for Worker `verif-hash` checks. |
| `FLW_BASE_URL` | `https://api.flutterwave.com/v3` | Flutterwave v3 API. |
| `FLW_USD_ENABLED` | `false` | Turn on only after USD is enabled on the account. |
| `FLW_ESCROW_STRATEGY_ENABLED` | `false` | Keep off until gates are met. |
| `FLW_HOLD_CONFIRMED` / `FLW_LEGAL_OPINION_ON_FILE` | `false` | Required before `ledger_hold`. |
| `ESCROW_PARTNER_*` | — | Licensed partner skeleton (Prompt 38/50). |

Worker webhook: `POST /flutterwave` (verif-hash). Checkout shows **Protected payments are coming soon** while escrow wording is not live-approved. Run `pnpm copy-lint` in CI.

### Flutterwave sandbox scripts

From the repo root (loads `FLW_*` from `.env.local`):

```bash
# Plain hosted checkout
node scripts/flutterwave-sandbox-checkout.mjs

# DIRECT_SPLIT: vendor subaccount + AskAlert commission
node scripts/flutterwave-sandbox-direct-split.mjs

# Refund a successful TEST txn (by id or tx_ref)
node scripts/flutterwave-sandbox-refund.mjs --txn=10643330
# or: node scripts/flutterwave-sandbox-refund.mjs --tx-ref=aa_sandbox_…

# Payout / transfer to Flutterwave TEST bank account
node scripts/flutterwave-sandbox-transfer.mjs
```

Optional for split: `FLW_VENDOR_SUBACCOUNT=RS_…` (reuse), `FLW_SPLIT_COMMISSION_PCT=10`.  
Optional for refund: `FLW_REFUND_TXN_ID`, `FLW_REFUND_TX_REF`, `FLW_REFUND_AMOUNT_MAJOR`.  
Optional for transfer: `FLW_TRANSFER_BANK`, `FLW_TRANSFER_ACCOUNT`, `FLW_TRANSFER_AMOUNT_MAJOR`.

**Sandbox account prerequisites (Flutterwave dashboard):**
- Refunds need enough TEST wallet balance / a refundable successful charge.
- Transfers often require **IP whitelisting** under Settings → API / Transfer settings before `/transfers` succeeds.
- Keep using TEST keys only until Flutterwave activates live mode for AskAlert.

## Environment variables

Set these on each Pages project (Production + Preview):

### Web (`askalert.com` / `www.askalert.com`)

| Name | Example | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `https://www.askalert.com` | No trailing slash. Never a `*.vercel.app` or `*.pages.dev` placeholder once the custom domain is live. |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | `2348026047303` | Digits only. Placeholder `2348000000000` fails the production build. |
| `NEXT_PUBLIC_USE_SUPABASE` | `false` | `true` only after Supabase is seeded. |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://….supabase.co` | Required when Supabase is on. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `…` | Public anon key (RLS-protected). |
| `NEXT_PUBLIC_EMAIL_LOGO_URL` | `https://www.askalert.com/brand/askalert-logo-email.png` | Absolute HTTPS logo for transactional mail. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | `B…` | Public half of VAPID pair for web push. |

### Auth emails (Supabase Edge — not Pages env)

Do **not** put Resend / hook secrets on Cloudflare Pages. Set them with `supabase secrets set` (see `docs/AUTH.md` and `supabase/functions/.env.example`):

| Secret | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Primary send via Resend HTTP API |
| `SEND_EMAIL_HOOK_SECRET` | `v1,whsec_…` from Authentication → Hooks → Send Email |
| `EMAIL_FROM` | e.g. `AskAlert <auth@askalert.com>` |
| `EMAIL_LOGO_URL` / `EMAIL_SITE_URL` | Branding in hook-rendered templates |
| `BREVO_API_KEY` | Optional HTTP fallback (not SMTP) |

Deploy: `pnpm emails:sync-edge && supabase functions deploy send-auth-email --no-verify-jwt`  
Enable the hook under **Authentication → Hooks**. Raise **Authentication → Rate Limits → Email** after the hook is on (local `config.toml` uses `email_sent = 30`; do not reset it to 2).

### Admin (`admin.askalert.com`)

| Name | Example | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `https://admin.askalert.com` | Admin public URL. |
| `NEXT_PUBLIC_USE_SUPABASE` | `false` | Same flag pattern as web. |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://….supabase.co` | When Supabase is on. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `…` | Browser client only on static hosting. |

**Do not** put `SUPABASE_SERVICE_ROLE_KEY` in Pages env for these static apps. Service-role writes belong on a trusted Worker later.

## Cloudflare Access (admin)

HTTP Basic Auth middleware is removed. Protect the admin hostname with **Cloudflare Access** (Zero Trust) as **defence in depth** on top of app login:

1. Zero Trust → Access → Applications → Add application → Self-hosted
2. Application domain: `admin.askalert.com`
3. Policy: allow your team email addresses (Google / one-time PIN / etc.)
4. Confirm the free plan covers your small team before relying on it commercially

App login (Prompt 27) already requires an active `admin_*` role plus TOTP when MFA is enabled. Access is still recommended so the sign-in page itself is not on the open internet.

Admin `robots.txt` still disallows all crawlers. `_headers` also sends `X-Robots-Tag: noindex, nofollow`.

### Admin security checklist

- [ ] `admin.askalert.com` custom domain on the Admin Pages project
- [ ] Admin Pages env: `NEXT_PUBLIC_USE_SUPABASE=true`, Supabase URL + anon key, `NEXT_PUBLIC_SITE_URL=https://admin.askalert.com`
- [ ] Migration `20260330000001_admin_ops.sql` applied (`pnpm db:push` / remote)
- [ ] First super admin: see "A locked-out super admin" in `docs/PILOT_OPERATIONS.md`
- [ ] Supabase Auth → MFA (TOTP) enabled for the project
- [ ] Staff invited only on the admin Staff page (`/staff`), never public sign-up; each email also added to the Access policy
- [ ] Cloudflare Access policy on `admin.askalert.com`, with each staff email on its allow-list
- [ ] No `SUPABASE_SERVICE_ROLE_KEY` in Pages environment variables
- [ ] Idle timeout (30 minutes) and “Sign out everywhere” verified on a staff laptop

## Domains

1. Add `askalert.com` and `www.askalert.com` to the **web** Pages project.
2. Add `admin.askalert.com` to the **admin** Pages project.
3. Follow Cloudflare DNS instructions for your registrar (or move DNS to Cloudflare).
4. Update `NEXT_PUBLIC_SITE_URL` on each project, then redeploy.
5. Only after phone testing looks good, turn off any old Vercel project.

## What ships as static files

- `public/_headers` — CSP and browser hardening, long cache for `/_next/static`, brand, icons
- `public/_redirects` — SPA-style 200 rewrites for dynamic `/app/*` (web) and `/categories/*` (admin) shells
- `public/health.json` — `{ "ok": true }` for uptime checks (replaces `/api/health`)
- `public/og.png` / `public/twitter-og.png` — static Open Graph images (web)
- `public/sw.js` — Serwist service worker (web PWA + offline `/offline/`)

## Local production check

```powershell
# From repo root — needs real-looking env (see apps/web/.env.local)
pnpm --filter @askalert/web build
pnpm --filter @askalert/admin build

# Serve the static folders (no Next server)
npx --yes serve apps/web/out -l 3000
npx --yes serve apps/admin/out -l 3001
```

Smoke-test:

- `http://localhost:3000/` landing
- `http://localhost:3000/app/` app shell
- `http://localhost:3000/offline/` offline page
- `http://localhost:3000/health.json`
- DevTools → Application → Service Worker registered; Network offline → `/offline/` fallback
- `http://localhost:3001/` admin shell (Access is Cloudflare-only)

## Supabase free plan (Prompt 15)

Region for this project: **eu-west-1** (`krrvatcjgytdbsiyvqyh`). Prefer staying on free until the first real escrow hold, then upgrade to Pro.

### Check before you push (required)

Run this before every `pnpm db:push` and before every Edge Function deploy. It needs no Docker and touches no real project.

```powershell
pnpm verify:setup   # once. Installs the check tools inside tools/verify only
pnpm verify:db
```

It starts a throwaway Postgres on this machine, replays every migration in order, then runs the scenarios in `tools/verify/scenarios`. One scenario file serves the real `vendor-identity-check` Edge Function under Deno, wired to the real database and to a fake Bytid. Every line must say `ok`. If anything says `FAIL`, do not deploy.

Known gap: migration `20260331000001` needs the Lagos root area from `supabase/seed.sql`. The check adds that row first. A brand new project (`supabase db reset`) would fail at that migration.

Still done by hand: a real sign-in through the wizard in a browser, and one run against the Bytid sandbox key.

For a quick re-run of one scenario file while you work, set `VERIFY_ONLY` (for example `$env:VERIFY_ONLY='30-'`). Clear it again (`Remove-Item Env:VERIFY_ONLY`) before the check that counts. Only a run with no filter proves a deploy is safe.

### Admin vendor review (Prompt 72)

Migration `20260362000001_admin_vendor_review.sql` replaces how vendors are approved. Push it with the rest of the Phase 8 migrations, in order, and ship the admin build in the same release.

- It **drops** the old `admin_review_vendor` and `admin_list_pending_vendors`. An old admin build that is still open will get errors on the vendor queue until it is reloaded. That is wanted: the old approve had no checks.
- Approve now needs: nothing missing, no file still scanning or rejected, and every checklist item ticked. It gives the `id` tier (and `business` for a registered business). It never gives `trusted`.
- Super admin and operations approve, reject, suspend and unsuspend. Support can ask for more information. Read-only sees the profile only, not files, the identity check or the guarantor.
- `create_vendor_lead` now returns `vendor_not_approved` for any vendor who is not approved. Suspending a vendor stops new leads at once.
- Rollback: `supabase/rollbacks/20260362_admin_vendor_review_down.sql`. It does not bring the old approve function back.

### Vendor status feedback (Prompt 73)

Migration `20260363000001_vendor_status_feedback.sql` makes every status change tell the vendor. Push it after the Prompt 72 migration, and ship the web build in the same release.

- One trigger on `vendor_profiles` writes an in-app notification for each status change (submitted, needs info, approved, back after a pause, rejected, suspended). The link goes to the right step. Notifications hold no personal data and never carry the admin's message. The words stay on the profile, for the vendor to read in the app.
- A signed-in user can now read their own notifications and mark them read. They cannot add, reword or delete them.
- The same trigger queues one email in `vendor_status_emails`. The email uses the **same layout as the auth emails** and the same senders (Resend, then Brevo). It also follows the notification router: the vendor's saved channels, quiet hours (Lagos time) and a verified address.
- WhatsApp is not used here. It needs an approved template first.
- The email is **off** until a super admin turns it on in Admin, Settings. In-app notifications always work.
- Rollback: `supabase/rollbacks/20260363_vendor_status_feedback_down.sql`.

Deploy the function after the migration. Keep the gateway's JWT check on. The cron job sends the functions bearer key.

```powershell
pnpm emails:sync-edge
node scripts/bundle-vendor-status.mjs
npx supabase functions deploy send-vendor-status-email
```

It reads the secrets that `send-auth-email` already uses: `RESEND_API_KEY`, `EMAIL_FROM`, `CRON_SHARED_SECRET` (and `BREVO_API_KEY`, `EMAIL_LOGO_URL` if you set them). No new secret. The cron job `askalert-vendor-status-email-every-minute` calls it only when an email is waiting. It needs the same `app_runtime_config` keys as the other cron jobs: `functions_base_url`, `cron_shared_secret` and `functions_auth_bearer` (or `functions_anon_key`).

Run `pnpm verify:db` before pushing and show the result. Scenarios `40-` and `41-` cover this prompt.

### Admin request management (Prompt 74)

Migration `20260364000001_admin_request_management.sql` powers the Requests queue, the request detail, the eight actions, the dashboard numbers and the visit funnel. Push it after the Prompt 73 migration, and ship the admin build in the same release.

- New table `request_events` (what an admin did to a request). Nobody reads it directly. Only the admin functions write to it.
- Every action writes one `audit_log` row and one `request_events` row. Roles are checked in the database: super admin and operations act, support can only message the buyer, read-only can only view.
- **Outreach is not live.** Nudge, widen, narrow and add a vendor are only recorded until the setting `requests.leads_live` is turned on (it starts **off**). The screen says "Leads are not live yet." No message is sent to a vendor. Turn it on when Prompt 65 is live.
- WhatsApp buyers are never messaged from here. The screen links to the WhatsApp desk. In-app buyers get an in-app notification.
- Cancel is refused while paid work is open. Reasons stay inside the team and are never sent to buyers or vendors.
- Phone numbers and emails inside a request are hidden on the admin screens. The buyer shows as the last four digits. The check-in code is never returned.
- The dashboard numbers and the visit funnel come from the tables. The hard-coded 128, 46 and 31% are gone.
- Rollback: `supabase/rollbacks/20260364_admin_request_management_down.sql`. It drops `request_events` and its history.

No Edge Function changes. Run `pnpm verify:db` before pushing and show the result. Scenario `50-` covers this prompt.

### Document replacement rule (Prompt 75 gate)

Migration `20260364000002_document_replacement_blockers.sql` changes one rule. A rejected or expired vendor file no longer blocks approval once a newer usable file of the same kind, service and requirement exists. Before this, the old file blocked approval for good. Push it after `20260364000001`, in the same release as the admin build.

- Rollback: `supabase/rollbacks/20260364_document_replacement_blockers_down.sql`. It restores the old blocker rule. No rows change.
- Scenario `51-` covers it (Journey C, expired document).

### Apply schema + seed

```powershell
pnpm db:push
pnpm db:seed
```

Enable Dashboard extensions if a migration notices them missing: **pgmq**, **pg_cron**, **pg_net**.

### Edge Functions

```powershell
# Bundle WhatsApp processors into process-jobs before deploy (Prompts 51–52)
node scripts/bundle-whatsapp-process.mjs
node scripts/bundle-whatsapp-outbound.mjs

npx supabase functions deploy ingest-webhook
npx supabase functions deploy process-jobs
npx supabase functions deploy send-push
npx supabase secrets set WEBHOOK_SHARED_SECRET=… CRON_SHARED_SECRET=…
```

### Document scanner (Prompt 70)

Vendor files (max 2 MB, JPEG, PNG, WebP or PDF) are scanned with ClamAV by a small app in `apps/scanner`. Nothing is scanned until you finish these steps. Until then every upload still works and is marked "Not scanned. A person will check it." with the reason shown to admins.

The machine **stops when idle and starts on the next file**. A scan job waits up to about 2 minutes for it, showing "Scanning". Definitions are kept on a 1 GB volume.

Cost: Fly's free plan includes $5 of usage a month **only after you add a card** ($1 of starter credit without one). Past $5 it moves to pay-as-you-go. Set an email alert with `fly billing alert set 10` (run `fly version upgrade` first). An alert does not cap spending.

Run all of this in **one PowerShell window**, so `$token` is kept. Never paste the token into chat, a file or the repo.

1. From `apps/scanner`:
   ```powershell
   fly auth login
   fly apps create askalert-scanner
   fly volumes create clamav_db --app askalert-scanner --region lhr --size 1
   $bytes = New-Object byte[] 32
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
   fly secrets set SCANNER_TOKEN=$token
   fly deploy --ha=false
   ```
2. Give the same token to the Edge Function:
   ```powershell
   cd ..\..
   npx supabase secrets set VENDOR_SCANNER_TOKEN=$token --project-ref <project-ref>
   npx supabase functions deploy process-jobs --project-ref <project-ref> --yes
   ```
3. Switch scanning on. In the Supabase SQL editor:
   ```sql
   insert into public.app_runtime_config (key, value)
   values ('vendor_scanner_url', 'https://askalert-scanner.fly.dev')
   on conflict (key) do update set value = excluded.value;
   ```
4. Test from the same window. The first call may take a minute or two:
   ```powershell
   powershell -ExecutionPolicy Bypass -File apps\scanner\smoke-test.ps1 -Url https://askalert-scanner.fly.dev -Token $token
   ```
   To test a cold start, run `fly machine list --app askalert-scanner`, `fly machine stop <id> --app askalert-scanner`, then the test again.

An admin can switch the scanner off under Settings (Visit photo). Visit photos then wait on the Visit photos page for approval, and vendor documents are marked not scanned.
5. Files marked "not scanned" before this step can be scanned again with `request_vendor_document_rescan(document_id)` (admin only).

**Redeploy after a change in `apps/scanner`.** The scanner also draws each chat photo again, makes its small copy and looks for a QR code. Until the new version runs, every photo waits for staff.

1. The libvips licence is approved (29 December 2026, `docs/SCANNER_LICENCES.md`). The build stops if a package with any other unapproved licence is added.
2. From `apps/scanner`:
   ```powershell
   fly auth login
   fly deploy --ha=false --app askalert-scanner
   ```
   The build must print `Licences OK` and `photo step starts`. The token, the address and the volume stay as they are.
3. Set the token in this window, then test. Read the token from your password manager; Fly does not show it again.
   ```powershell
   $token = Read-Host 'Scanner token'
   powershell -ExecutionPolicy Bypass -File smoke-test.ps1 -Url https://askalert-scanner.fly.dev -Token $token
   ```
   It must end with `PASS`, including step 4, the photo.
4. Apply the database migrations, then deploy `process-jobs`. In that order: the function calls `record_photo_thumb` from migration 407.
5. In Admin, Usage costs and limits, check that **Photos before payment** says "Every photo goes to staff".

If something is wrong, go back with `fly releases --image --app askalert-scanner` and `fly deploy --ha=false --app askalert-scanner --image <the earlier image>`. Photos then wait for staff; none is let through unchecked.

Test it with the harmless EICAR test string in a `.pdf` named file. It must come back "rejected".

**Vendor face check (Bytid).** Off until the switch is on under Settings → Verification. Each check is billed by Bytid, so keep it off until you are ready.

1. Put the Bytid key and environment in the Edge Function secrets. Use the sandbox key (`uvk_test_`) and `BYTID_ENV=sandbox` first:
   `npx supabase secrets set BYTID_API_KEY=… BYTID_ENV=sandbox`
   Never commit keys. The function rejects mismatched key/env pairs (`uvk_test_` in `production`, or `uvk_live_` in `sandbox`) with `503 env_mismatch`.
2. Bundle and deploy the function: `node scripts/bundle-vendor-identity.mjs`, then `npx supabase functions deploy vendor-identity-check`.
3. Sandbox safety: while `BYTID_ENV=sandbox`, every check is tagged `sandbox` in `identity_checks` and `vendor_profiles.identity_check_env`. Admin review shows a red **SANDBOX result — not a real verification** banner and blocks Approve until a live check passes or an admin marks it manually verified.
4. Go live only after Bytid approves live access. Replace both secrets together:
   `npx supabase secrets set BYTID_API_KEY=uvk_live_… BYTID_ENV=production`
   Leave `BYTID_BASE_URL` at its default (`https://api.bytid.com/v1`). Make sure `VENDOR_APP_ORIGIN` is the vendor site (`https://www.askalert.com`), because Bytid sends vendors back there.
5. Emergency kill switch: if BytID goes down or misbehaves, toggle **Emergency kill switch** under Admin → Settings → Verification (`verification.identity_kill_switch`). All vendors immediately route to manual review with zero calls to BytID.

**Why `verify_jwt = false` on `vendor-identity-check`:** Supabase projects using ES256 asymmetric user JWTs reject valid access tokens at the Edge gateway when `verify_jwt = true`. To prevent auth failures while maintaining strict security, `vendor-identity-check/index.ts` enforces:
- Bearer token verification via `client.auth.getUser(token)` on every request (`401 not_signed_in` on missing/invalid/expired tokens).
- Strict CORS origin allowlist (`https://www.askalert.com`, `https://askalert.com`, `VENDOR_APP_ORIGIN`, and localhost dev origins).
- 4 KB request body size cap (`413 body_too_large`) and Zod schema validation.
- Per-user rate limits (5 starts/hour, 10/day) and lifetime cap (20/account) enforced from `public.identity_checks` (`429 rate_limited` / `cost_cap_reached`).
- Zero PII, ID numbers, photos, tokens, or raw provider payloads in logs or browser responses.

**WhatsApp number activation & carrier number recycling (Prompt 77).**
- Set `NEXT_PUBLIC_WHATSAPP_NUMBER` (digits only, `2348026047303`) in Cloudflare Pages for `apps/web` so the **Open WhatsApp to verify** button points to AskAlert's live WhatsApp Business number.
- One active verified WhatsApp number belongs to exactly one AskAlert account (`public.verified_phones`, partial unique index on `phone_e164 where released_at is null`). Unverified numbers never block sign-up; first to verify wins.
- **Carrier recycling & lost SIM recovery:** Nigerian mobile carriers recycle inactive numbers after ~90–180 days. If a new owner receives a recycled number (or a user loses their SIM), support confirms identity (via the existing identity check or account verification), an operations or super admin calls **Release WhatsApp number** on Admin → Users (`admin_release_verified_phone`, audited with a required reason), and the new/recovered owner re-verifies with a fresh `VERIFY AA-XXXXXX` code.
- Sending `STOP` on WhatsApp sets `whatsapp_identities.opted_out_at` and pauses messages, but never unverifies `verified_phones`.

Notes:
- If the scanner is down, `process-jobs` retries up to 5 times. After that the file is marked "not scanned" with the reason `scanner_unreachable`. A person can still review and approve.
- The scanner never stores files. It logs only the size and the result.

### WhatsApp Cloud API (Prompts 51–53)

Roll out in order: `shadow` → `allowlist` → `live`. Keep `WHATSAPP_LIVE_ENABLED=false` until allowlist replies work on your phone. Ops runbook: [RUNBOOK_WHATSAPP.md](./RUNBOOK_WHATSAPP.md). Admin console: `/whatsapp`.

| Secret / var | Where | Notes |
| --- | --- | --- |
| `WHATSAPP_VERIFY_TOKEN` | Worker (`wrangler secret put`) | Meta webhook challenge |
| `WHATSAPP_APP_SECRET` | Worker | `X-Hub-Signature-256` |
| `WHATSAPP_FORWARD_STATUSES` | Worker env/secret | `failed` (default) \| `delivered` \| `all`. Higher modes multiply webhook volume/cost. |
| `WEBHOOK_SHARED_SECRET` | Worker + Supabase secrets | Forward auth |
| `WHATSAPP_PHONE_NUMBER_ID` | Supabase secrets | Graph send + filter inbound |
| `WHATSAPP_WABA_ID` | Supabase secrets | Ops / health |
| `WHATSAPP_ACCESS_TOKEN` | Supabase secrets | Permanent **system user** token (never commit) |
| `WHATSAPP_GRAPH_VERSION` | Supabase secrets | Default `v21.0` |
| `WHATSAPP_LIVE_ENABLED` | Supabase secrets | Master send flag |
| `WHATSAPP_REPLY_MODE` | Supabase secrets | `off` \| `shadow` \| `allowlist` \| `live` |
| `WHATSAPP_ALLOWLIST` | Supabase secrets | Digits only, comma-separated |
| `WHATSAPP_PILOT_CAPTURE` | Supabase secrets | Legacy; default `false`. Does not skip request-quota gating |
| `PHONE_HASH_SECRET` | Supabase secrets | HMAC for `phone_hash` |
| `functions_auth_bearer` | `app_runtime_config` | Service role (or anon) so pg_cron can call Functions gateway |
| `functions_base_url` | `app_runtime_config` | `https://<ref>.supabase.co/functions/v1` |
| `cron_shared_secret` | `app_runtime_config` | Same as `CRON_SHARED_SECRET` |

```powershell
# Shadow (process + record, do not send)
npx supabase secrets set WHATSAPP_PHONE_NUMBER_ID=… WHATSAPP_ACCESS_TOKEN=… WHATSAPP_LIVE_ENABLED=false WHATSAPP_REPLY_MODE=shadow WHATSAPP_GRAPH_VERSION=v21.0 PHONE_HASH_SECRET=… --yes

# Allowlist send (your number only) — Prompt 52 live check
npx supabase secrets set WHATSAPP_LIVE_ENABLED=true WHATSAPP_REPLY_MODE=allowlist WHATSAPP_ALLOWLIST=23470XXXXXXXX --yes
```

**Token rotation:** create a new system-user token in Meta Business settings → System users → Generate token; `supabase secrets set WHATSAPP_ACCESS_TOKEN=…`; revoke the old token in Meta. Never put tokens in git, Pages, or `DEPLOYINFO.md`.

**Health:** `GET /functions/v1/process-jobs?health=1` with service-role Bearer → quality rating, messaging limit tier, rollout flags, outbox/dead-letter ops counts.

**Outbox:** `process-jobs` claims `whatsapp_outbox` (`queued` → `sending` → `sent` / `failed` / `skipped` / `shadow`). At-most-once: no auto-retry after Graph timeout.

**Prompt 53 capture:** on confirm, inserts `requests` with `request_source=whatsapp`, updates thread `request_id`, writes confirmation to outbox. Optional free-text Claude uses `ANTHROPIC_API_KEY`. Catalog gaps land in `catalog_gaps`.

**Prompt 54 templates:** table `whatsapp_templates`; docs `WHATSAPP_TEMPLATES.md`; admin `/templates`. Sync: `POST /functions/v1/process-jobs?sync_templates=1` (service-role) after Meta approval. Requires `WHATSAPP_WABA_ID`. Quiet-hour deferral uses `whatsapp_outbox.not_before`.

**Prompt 58 media:** private Storage bucket `message-media` (created by migration `20260351000001_whatsapp_media_p58.sql`). Files are stored by thread and message id. Admins read them with signed URLs that last about 5 minutes. Original file names are not stored.

Keep `WHATSAPP_MEDIA_DOWNLOAD=false` until you want inbound photos and voice notes saved. Allowlist tests can turn it on without leaving allowlist mode:

```powershell
npx supabase secrets set WHATSAPP_MEDIA_DOWNLOAD=true --yes
node scripts/bundle-whatsapp-process.mjs
node scripts/bundle-whatsapp-outbound.mjs
npx supabase functions deploy process-jobs
```

| Secret | Default | Notes |
| --- | --- | --- |
| `WHATSAPP_MEDIA_DOWNLOAD` | `false` | Download inbound image, audio, document, and video |
| `WHATSAPP_STT_ENABLED` | `true` | Voice notes. No transcript unless a provider URL is set |
| `WHATSAPP_STT_URL` | empty | POST raw audio to `apps/stt-proxy`. Success JSON `{ version, text, quality, confidence: null, language, duration_seconds, provider }` |
| `WHATSAPP_STT_API_KEY` | empty | Bearer token. Must match the Worker secret `ASKALERT_STT_KEY`. Never commit it |
| `STT_PROVIDER` | `workers-ai` | Set on the Worker, not on this function. `workers-ai` (default), `openai`, or `deepgram` |

**Retired secrets.** These are no longer read. Each is a setting in Admin, Usage costs and limits. Before the deploy, look up the value you set (Supabase shows only that a secret exists, so use your own record), put it in the setting, then remove the secret.

| Secret, retired | Setting in Admin | Note |
| --- | --- | --- |
| `WHATSAPP_STT_DAILY_CAP` | Voice notes turned into text for one person in a day | same number |
| `WHATSAPP_MEDIA_RETENTION_DAYS` | WhatsApp photos and voice notes are kept for | days |
| `WHATSAPP_MEDIA_MAX_IMAGE_BYTES` | Largest WhatsApp image taken in | MB: bytes divided by 1048576 |
| `WHATSAPP_MEDIA_MAX_AUDIO_BYTES` | Largest WhatsApp voice note taken in | MB |
| `WHATSAPP_MEDIA_MAX_DOCUMENT_BYTES` | Largest WhatsApp document taken in | MB |
| `WHATSAPP_MEDIA_MAX_VIDEO_BYTES` | Largest WhatsApp video taken in | MB |
| `WHATSAPP_MEDIA_MAX_PHOTOS` | WhatsApp photos kept on one request | same number |
| `WHATSAPP_MEDIA_PER_HOUR` | WhatsApp files one number can send in an hour | same number |

```powershell
npx supabase secrets unset WHATSAPP_STT_DAILY_CAP WHATSAPP_MEDIA_RETENTION_DAYS WHATSAPP_MEDIA_MAX_IMAGE_BYTES WHATSAPP_MEDIA_MAX_AUDIO_BYTES WHATSAPP_MEDIA_MAX_DOCUMENT_BYTES WHATSAPP_MEDIA_MAX_VIDEO_BYTES WHATSAPP_MEDIA_MAX_PHOTOS WHATSAPP_MEDIA_PER_HOUR
```

While one is still set, a super admin sees a warning at the top of Admin.

Apply migration `20260354000001_stt_transcripts.sql` before redeploying `process-jobs`. It stores one transcript per media id so the same voice note is not transcribed twice.

Deploy the Worker from `apps/stt-proxy`:

```powershell
pnpm exec wrangler login
pnpm exec wrangler secret put ASKALERT_STT_KEY
pnpm exec wrangler deploy
```

Then set the function secrets to the printed `*.workers.dev` URL and the same key, and redeploy `process-jobs`. A non-2xx response is retried. `silence`, `too_long`, and `too_short` are recorded and not retried. Logs may include ids, duration, provider, status, and error_code only.

Retention runs inside `process-jobs` desk maintenance. Hold a file for an open claim with `select public.hold_message_media_for_claim('<media id>', true);` (service role). There is no claims table yet, so nothing sets that hold automatically.

Admin desk: attach a photo or PDF while the 24-hour window is open and the thread is human-controlled. Read-only admins can view media and cannot send it.


### Web push (Prompt 17)

Generate VAPID keys locally (do not commit them):

```powershell
npx --yes web-push generate-vapid-keys
```

Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY` on Cloudflare Pages (web). Set Edge secrets:

```powershell
npx supabase secrets set VAPID_PUBLIC_KEY=… VAPID_PRIVATE_KEY=… VAPID_SUBJECT=mailto:ops@askalert.com
```

`send-push` uses the npm `web-push` library (via esm.sh) because it speaks the standard VAPID Web Push protocol without Firebase. Gone subscriptions (HTTP 404/410) are deleted; other failures increment `failed_count`.

Email fallback for important events (`quotes_ready`, `booking_confirmed`) uses a **Resend** interface (`ResendEmailProvider`) — free tier, secret `RESEND_API_KEY` only on Edge.

Point the Worker `SUPABASE_FUNCTION_URL` at:

`https://<project-ref>.supabase.co/functions/v1/ingest-webhook`

Configure cron HTTP target (service role / SQL editor):

```sql
insert into public.app_runtime_config (key, value) values
  ('functions_base_url', 'https://<project-ref>.supabase.co/functions/v1'),
  ('cron_shared_secret', '<same as CRON_SHARED_SECRET>'),
  -- Required: Supabase Functions gateway rejects cron without Authorization.
  -- Use the service role key (or anon key). Same value as Dashboard → Settings → API.
  ('functions_auth_bearer', '<SUPABASE_SERVICE_ROLE_KEY>')
on conflict (key) do update set value = excluded.value;
```

Without `functions_auth_bearer`, `pg_cron` calls to `process-jobs` return `401 UNAUTHORIZED_NO_AUTH_HEADER` and WhatsApp jobs sit unprocessed.

### Ivy Club release

1. Apply the migrations first (club: 418 to 425 and 430 to 432).
2. Then deploy `initiate-payment` (it reads the dollar choice from migration 424) and `process-jobs` (it calls the join functions from 430 and 431).
3. Then the web and admin builds.
4. Before turning `club_enabled` on: make one WhatsApp group per side by hand, and paste each invite link in Admin, Ivy Club, WhatsApp groups. Without a link, new members are told it will arrive soon.
5. The club stays off until the wording in `docs/LEGAL_WORDING_NEEDED.md` is approved. During the WhatsApp pilot, a number outside the allowlist can join with a code but gets no WhatsApp reply; the club page shows the group link.

### Key for the prize winners' details

A winner's name, address or bank account is locked with a key that lives only in the Edge Function secrets. No draw can go live until it
is set, and the Prize Draw page in Admin says so. Do this when you prepare the first draw, after `prize-details` and `process-jobs` are
deployed.

1. In your password manager, make a password of 64 letters and digits. Save it there as "AskAlert PRIZE_WINNER_KEY". A shorter one than
   40 characters is refused.
2. Run this in PowerShell from the repo folder. What you paste is not shown and is not kept in the command history.

```powershell
$s = Read-Host "Paste PRIZE_WINNER_KEY" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "PRIZE_WINNER_KEY=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

3. Wait a few minutes, then open Admin, Prize Draw. The warning about the key must be gone.

**To change the key:** leave the old one, and run the same command with the name `PRIZE_WINNER_KEY_2` (then `_3`, up to `_9`). New details
use the highest number. `process-jobs` writes older details again with it by itself. Remove the old secret only a day later, and only if
the Prize Draw page shows no warning about details that cannot be opened. If a key is lost, what it locked cannot be opened by anyone:
ask those winners to send their details again.

### WhatsApp send fixes

Apply migration 433, then deploy `process-jobs`. Do this before any template is marked approved: the older function sends an approved
template to real people even in shadow or allowlist mode.

### Feature flag

Set on Pages (and local `.env.local`) when ready:

- `NEXT_PUBLIC_USE_SUPABASE=true`
- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`

Leave `false` to keep mock category seeds for local development. Admin dashboard shows a **Database size** card from `db_size_snapshots` when Supabase is on.

### Backups + keep-alive (GitHub Actions)

- `.github/workflows/supabase-backup.yml` — nightly encrypted `pg_dump`
- `.github/workflows/supabase-keepalive.yml` — daily health ping
- Restore guide: `docs/supabase-backup-restore.md`

Required repo secrets: `SUPABASE_DB_URL_READONLY`, `BACKUP_GPG_PASSPHRASE`. Optional: `SUPABASE_SCRATCH_DB_URL`, `KEEPALIVE_HEALTH_URL`, S3 upload keys.

### Upgrade triggers

Upgrade to **Supabase Pro** at the **first real escrow hold** for:

- Daily managed backups
- No free-plan pausing
- Headroom for DB size / Edge invocations

Until then: watch DB size (warn at 350 MB), Worker requests/day, Edge Function invocations, and egress weekly.

## Webhook Worker (`apps/edge-webhooks`)

Single Cloudflare Worker front door for WhatsApp and Paystack webhooks.

| Item | Value |
| --- | --- |
| App | `apps/edge-webhooks` |
| Config | `wrangler.toml` |
| Routes | `GET/POST /whatsapp`, `POST /paystack`, `GET /health` |

### Deploy

```powershell
cd apps/edge-webhooks
pnpm exec wrangler login
pnpm exec wrangler deploy
```

Or from the repo root:

```powershell
pnpm --filter @askalert/edge-webhooks deploy
```

### Secrets (never commit)

Set each secret with Wrangler (prompts for the value):

```powershell
pnpm --filter @askalert/edge-webhooks exec wrangler secret put WHATSAPP_VERIFY_TOKEN
pnpm --filter @askalert/edge-webhooks exec wrangler secret put WHATSAPP_APP_SECRET
pnpm --filter @askalert/edge-webhooks exec wrangler secret put PAYSTACK_SECRET
pnpm --filter @askalert/edge-webhooks exec wrangler secret put FLW_SECRET_HASH
pnpm --filter @askalert/edge-webhooks exec wrangler secret put WEBHOOK_SHARED_SECRET
pnpm --filter @askalert/edge-webhooks exec wrangler secret put SUPABASE_FUNCTION_URL
```

| Secret | Purpose |
| --- | --- |
| `WHATSAPP_VERIFY_TOKEN` | Meta webhook verify challenge |
| `WHATSAPP_APP_SECRET` | Validates `X-Hub-Signature-256` |
| `PAYSTACK_SECRET` | Validates `x-paystack-signature` (HMAC SHA-512) |
| `FLW_SECRET_HASH` | Flutterwave dashboard secret hash (`verif-hash` header) |
| `WEBHOOK_SHARED_SECRET` | Sent as `x-askalert-webhook-secret` to Supabase |
| `SUPABASE_FUNCTION_URL` | Edge Function URL that receives forwarded events |

**Flutterwave webhook URL after deploy:** `https://askalert-edge-webhooks.<your-subdomain>.workers.dev/flutterwave`  
Set that URL + the same secret hash in Flutterwave Dashboard → Settings → Webhooks (Test mode).

Local .dev.vars (gitignored pattern via `.env*.local` / Wrangler): copy from `apps/edge-webhooks/.dev.vars.example`.

### Behaviour notes

- WhatsApp **sent / delivered / read** statuses are dropped
- Incoming **messages** and **failed** statuses are kept, deduped by id, then forwarded
- Logs only counts and error codes — never message text or phone numbers
- Point Meta and Paystack webhook URLs at the Worker hostname after deploy

## Optional: Vercel

Vercel is **not** required. If you keep a Vercel project temporarily:

- Root Directory still `apps/web` / `apps/admin`
- Build must produce `out/` (already configured via `output: 'export'`)
- Prefer Cloudflare for free static hosting going forward

## Checklist

- [x] Web Pages project builds `out/`
- [x] Admin Pages project builds `out/`
- [ ] Custom domains on Cloudflare
- [ ] Admin behind Cloudflare Access
- [x] WhatsApp CTAs use the real number
- [ ] OG preview shows `askalert.com` (not a preview hostname)
- [ ] Offline / PWA works on a phone
- [ ] Old Vercel deployment disabled after cutover
- [ ] Edge webhooks Worker deployed + secrets set
- [x] Supabase queue / retention / size monitoring migrations applied
- [x] Migration `20260333000001_site_pages.sql` applied (public pages + `site-assets` bucket)
- [x] Migration `20260334000001_mission_engine.sql` applied (requests/missions/offers/bookings)
- [x] Edge Function `agent-turn` deployed; set `ANTHROPIC_API_KEY` via `supabase secrets` before live agent calls (never in Pages env)
- [x] Edge Functions `ingest-webhook` + `process-jobs` deployed
- [ ] Set `WEBHOOK_SHARED_SECRET` / `CRON_SHARED_SECRET` + Worker `SUPABASE_FUNCTION_URL`
- [ ] GitHub secrets for backup + keep-alive; run backup workflow once
- [ ] Flip `NEXT_PUBLIC_USE_SUPABASE=true` after seed verify
- [ ] Upgrade Supabase to Pro at first real escrow hold

