# Deploy manifest: one combined deploy

Everything on local main after `baf360a`. Nothing here has been pushed, deployed or applied. The build and the full check have not been run on this commit: step 0 does both.

- **Commit to deploy:** `70d60469cfe3e707dc712adf0a8fca6ebdf9fc98`. The commit that adds this file comes right after it and changes documents only, so deploying that one gives the same app.
- **GitHub main now:** `8335e8f75044292da262e9d2dec3cd55e646d894` (the home page build fix, already merged in here as `c060caa`).
- **Production database:** expected at migration 480. Step 1 checks it.

## The order

0. In a clean copy of the commit: `pnpm verify:db`, `pnpm mock-guard`, `node scripts/check-bundles.mjs`, `pnpm build`. All must pass. Take a database backup.
1. In the Supabase SQL editor run the line below. It must say `20261211000480`. If it does not, stop: the preflight was made for 480.

   ```sql
   select max(version) from supabase_migrations.schema_migrations;
   ```

2. Run `docs/PREFLIGHT_PENDING_MIGRATIONS.sql` there. The first line must say `193 yes, 0 no`. It only reads. Any "no": do not push, send me the rows.
3. Choose a quiet hour. Do steps 4 to 6 without a pause between them.
4. Apply the migrations: `pnpm db:push`.
5. **At once** deploy `process-jobs`. **Migration 499 must go out together with `process-jobs`:** the older function builds WhatsApp templates in the old way, and Meta refuses them. Then deploy the other functions in the table.
6. Push the commit, so Cloudflare Pages builds web and admin. The new screens call functions from these migrations, so never push the web first.
7. Do the first-hour checks below, then `docs/BROWSER_CHECKLIST.md`.

## Migrations, in order (24)

| No. | What it does | To undo it | What does not come back |
|---|---|---|---|
| 481 | Plug: settings, switches, list of numbers seen before | Rollback file | The list. It is built again from verified numbers |
| 482 | Plug: invite codes | Rollback file | Every code stops working |
| 483 | Plug: who invited whom | Rollback file | Who invited whom |
| 484 | Plug: rewards tables | Rollback file | The record of why credit was given. The credit stays |
| 485 | Plug: the engine | Rollback file | Credit given stays and no longer ends |
| 486 | Plug: plan discount | Rollback file | Discounts not used yet |
| 487 | Plug: invite links | Rollback file | Nothing. New accounts get no referrer |
| 488 | Plug: JOIN on WhatsApp | Rollback file | **The old plain-text codes this migration clears. Nothing used them** |
| 489 | Plug: screens | Rollback file | Who shares their first name |
| 490 | Plug: abuse checks | Rollback file | Open reviews and card marks |
| 491 | Plug: "Book me" links | Rollback file | Requests to one vendor become ordinary ones |
| 492 | Plug: admin | Rollback file | Nothing |
| 493 | Prize Draw: tables | Rollback file | **Every draw, entry and sign-off** |
| 494 | Prize Draw: admin | Rollback file | Nothing |
| 495 | Prize Draw: tickets | Rollback file | Nothing |
| 496 | Prize Draw: the draw | Rollback file | **Winners' delivery details and the record of steps** |
| 497 | Index for audit history | Rollback file | Nothing. Pages get slow again |
| 498 | One slider to pay in two parts | Rollback file | Nothing. Bookings already paid keep their parts |
| 499 | WhatsApp templates as they are in Meta | Rollback file, **and the old `process-jobs` in the same minute** | Templates stopped by the category rule stay off until you sync in Admin |
| 500 | The two-part fee goes back in proportion | Rollback file | Fee lines already written stay, and are then called processing fee lines |
| 501 | No commission figure reaches a buyer | Rollback file | Nothing. **Undoing it lets buyers read the commission again** |
| 502 | Plug locked until the privacy policy is confirmed; card marks expire | Rollback file | Marks already deleted |
| 503 | The key for winners' details leaves the database | Rollback file, and the old `process-jobs` | **Details locked by the new way are deleted. Winners are asked again** |
| 504 | Live notices, and notices for photo review | Rollback file | Nothing. Notices already sent stay |

The files are `supabase/rollbacks/20261211000NNN_*.down.sql`. Undo from the newest down, one at a time, and never skip one. If only the web or admin is wrong, do not touch the database: roll back the page in Cloudflare Pages. Money that was sent, WhatsApp messages, emails and notices can never be called back.

All 24 were applied in order on a test database at 480, with Windows line endings too, which is what stopped the push at 401.

## Edge functions

| Function | Needed? | Why |
|---|---|---|
| `process-jobs` | **Must, right after the migrations** | 499, 502, 503, the draw check, new words in the WhatsApp bundles |
| `verify-payment` | **Must** | Shared payment check, and the card mark only while Plug is on |
| `reconcile-payment` | **Must** | The same |
| `send-push` | **Must before `staged_payout` goes on** | The new push for a vendor paid in two parts. Deploy it now to be done with it |
| `prize-details` (new) | **Must before Prize Draw goes on** | Locks and opens winners' details |
| `plug-code` (new) | **Must before Plug goes on** | Checks invite codes |
| `initiate-payment`, `send-auth-email`, `send-vendor-status-email`, `unsubscribe` | Optional | A shared wording file changed. What they send is the same |
| `account-security`, `auth-recovery`, `admin-staff` | Optional | A shared email file gained one message they do not send |

```powershell
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh
```

```powershell
npx supabase functions deploy verify-payment reconcile-payment send-push prize-details plug-code --project-ref krrvatcjgytdbsiyvqyh
```

**Webhook Worker, speech Worker and scanner:** no change. Do not deploy them. The web project has a new small server part for invite links, `/p/…`. It goes out with the web build.

New library: `@noble/curves` 1.9.7 (MIT), loaded by `process-jobs` only.

## Secrets and settings

No secret is needed for this deploy itself. These two are needed only before the feature they belong to goes on.

**1. `PRIZE_WINNER_KEY`**, before the first Prize Draw. The steps and how to change it later are in `DEPLOY.md`, "Key for the prize winners' details".

```powershell
$s = Read-Host "Paste PRIZE_WINNER_KEY" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "PRIZE_WINNER_KEY=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

**2. `PLUG_LINK_SECRET`**, before Plug Track. Make one password of 64 letters and digits. The same one goes in two places: Supabase with this command, and the **web** project in Cloudflare Pages (Settings, Variables and Secrets, type Secret), then deploy the web again. Until then every invite link says it is not open.

```powershell
$s = Read-Host "Paste PLUG_LINK_SECRET" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "PLUG_LINK_SECRET=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

Settings to decide in Admin, Usage costs and limits. None blocks the deploy.

| Setting | Starts at | Note |
|---|---|---|
| Two-part payment fee | 1 percent of the part released after the job | 0 to 20. Confirm it before `staged_payout` goes on |
| Largest share released at the start | 100 percent | Lower it if you do not want everything released at the start |
| Days a card mark is kept | 180 | 30 to 730 |
| Plug budget, rewards and limits | As approved in Phase 16 | Read them once before Plug goes on |

Also in Supabase, Database, Publications: `supabase_realtime` must list the `notifications` table after the push. Migration 504 adds it.

## Switches after the deploy

| Switch | State | What it waits for |
|---|---|---|
| `plug_enabled` | **OFF** | The lawyer, the privacy sentence published and recorded, `PLUG_LINK_SECRET` |
| `plug_referral_code_field` | **OFF** | The same |
| `prize_draw_enabled` | **OFF** | The lawyer's sign-off, `PRIZE_WINNER_KEY` |
| `staged_payout` | **OFF** | Approved wording, your yes to the fee, a test payment |
| `club_enabled`, `club_payments`, `club_dollar_payments`, `club_savings_claims`, `club_uncollected_policy` | **OFF** | Approved wording. As before |
| `chat_image_text_check`, `chat_media_into_whatsapp` | As they are now | Not touched here |
| `ESCROW_ENABLED` | **false** | Your written confirmation |
| `WHATSAPP_REPLY_MODE` | **allowlist** | The pilot |
| Refund timer `askalert-process-refunds` | **OFF** | You |

The migrations create the three new switches as off. They turn nothing on. Run this to see it:

```sql
select key, enabled from public.feature_switches order by key;
```

## The first hour

1. Admin, Health: no red line, and the job queue goes down.
2. In the SQL editor. The only row must be `notification_templates` (the wording of notices, which signed-in people may only read):

   ```sql
   select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r' and not relrowsecurity;
   ```

3. Admin, WA templates: no template you need is marked as stopped. Send one template to your own number on the allowlist, and it arrives.
4. One small real payment by you: paid, on the invoice, one row in Payments, no error in `verify-payment`.
5. Leave the notifications page open as a buyer, and send that buyer a chat message. The notice appears by itself, with a sound.
6. Add a work photo as a vendor. Staff get a notice, the photo opens in Media being checked, and the vendor gets a notice when it is approved.
7. As a signed-in buyer open a booking and an invoice. No commission figure is shown, and no page shows an error.
8. `/app/plug/` and `/prize-draw/` say they are not open.
9. Supabase, Edge Functions, logs of `process-jobs`: no error that repeats.

**Go back** (web and admin first, in Cloudflare) if a payment is not recorded, a page does not open for many people, or WhatsApp templates are refused. Go back in the database only for a fault that comes from it.

---

# The next deploy: migrations 505 to 508

A second round, **after** the deploy above is live and its first hour was good. Nothing here is pushed, applied or deployed. No secret is needed. Nothing in payments, payouts or refunds changes.

**Commit to deploy:** `b686f893d534c81032fbc403122f73e5e48bfda3`. It also holds the fix for picture uploads in Admin, Ivy Club, which needs no migration and could go out earlier.

**Do not mix the rounds.** `pnpm db:push` applies every migration in the folder. For the first round run it from a copy of the commit named at the top of this page, where 505 to 508 do not exist yet.

1. In a clean copy of the commit: `pnpm verify:db`, `pnpm mock-guard`, `node scripts/check-bundles.mjs`, `pnpm build`. Take a database backup.
2. `select max(version) from supabase_migrations.schema_migrations;` must say `20261211000504`.
3. Run `docs/PREFLIGHT_505_TO_508.sql` in the SQL editor. The first line must say `26 yes, 0 no`. It covers all 14 existing functions these migrations change.
4. `pnpm db:push`, then at once `process-jobs` (command above). No other function changes.
5. Push the commit, so web and admin build. Never the web first: the pages call the new functions.
6. Run steps B29 to B30 and A18 to A20 of `docs/BROWSER_CHECKLIST.md`.

| No. | What it does | To undo it | What does not come back |
|---|---|---|---|
| 505 | One rule for "Confirm job done". Stores the confirmed time, and fills it in for jobs already confirmed, from their own history. Old "Is the job done?" notices are closed. No money, payout or part changes | Rollback file | The filled-in times stay, and are right |
| 506 | The sync time of templates the code does not use | Rollback file | Nothing |
| 507 | WhatsApp window: switch, state, "Not now" record, counts, six settings | Rollback file, and the old `process-jobs` | Taps and "don't remind me" choices |
| 508 | Photos from WhatsApp to WhatsApp | Rollback file | Which photos have our own copy. They are then sent as a link |

| Switch | State | What it waits for |
|---|---|---|
| `window_prompt_enabled` | **OFF** | Your yes. In allowlist mode only people on the list ever see it |
| `chat_media_into_whatsapp` | **OFF** | The approved privacy sentence |

Before `window_prompt_enabled` goes on: `supabase_realtime` must list `whatsapp_window_signals` (507 adds it), and Admin, WhatsApp rollout, must show the reply mode under "WhatsApp window". "Not known yet" means `process-jobs` has not reported it, and then nobody sees the card.
