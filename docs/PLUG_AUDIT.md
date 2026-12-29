# Plug Track: audit before building (Phase 16, Prompts 159 to 162)

Written on 29 December 2026 at commit `972e6d1`, before any Phase 16 change. Read from the code, the migrations up to 480 and a local
test database. Nothing was run against production, and no personal data was read or printed.

## 1. What is left from the old Prompts 91 to 95

No referral tables, functions, screens or switches exist. Some pieces of an older WhatsApp idea (Prompt 78) do:

| Piece | Where | Today | Decision |
| --- | --- | --- | --- |
| `referral_code_attributed`, `referral_attributed_at` on `whatsapp_identities` | columns | The first message with `PLUG`, `REF` or `CODE` and a word after it is saved there **in plain text** | **Not reused.** The rule is hash only. The app stops writing it in Prompt 162. The columns stay, because the request function reads them |
| `detectReferralCode`, `recordReferralAttribution` | `packages/whatsapp-inbound/src/first-contact.ts`, `process-job.ts`, `process-jobs/supabase-store.ts` | Matches ordinary text too: "code 1234" is saved as a code | Replaced by a strict `JOIN <code>` reader |
| `referral_credits` on `whatsapp_identities` | column, read by `decideEntitlementGate` | Adds free requests for a number with no account. Nothing ever writes it, so it is 0 | Left alone, not used |
| `referralCode` in the request job data | `request_create` | Copied from the column above | Empty from now on |
| Referral template | template registry | Removed by migration 435 | Not brought back |

## 2. What Plug builds on

| Area | How it works today | Use in Plug |
| --- | --- | --- |
| Email sign-up | `apps/web/src/app/auth/sign-up/page.tsx` calls Supabase Auth directly. A trigger on `auth.users` makes the profile, always as a buyer; becoming a vendor comes later. A Google sign-up leaves the page and returns to `/auth/callback/` | The sign-up carries a **ticket** (a random ID), never the code |
| Turnstile | Checked by Supabase Auth for the sign-up itself. Our own functions check it with `verifyTurnstile`. A token works once | The code check uses a token of its own |
| New WhatsApp number | `docs/WHATSAPP_NEW_NUMBER_FLOW.md`. A number that is refused (replies off, or not on the allow list) leaves no rows | `JOIN <code>` is read after that check, so the pilot rule holds |
| Verified number | One table, `verified_phones`; one linking function, `link_whatsapp_identity_to_user`, used by the code, the claim link and the club | One trigger on each covers every way in |
| People known only by a WhatsApp user ID | `phone_e164` holds a stand-in built from the ID's hash; `bsuid_hash` holds the hash. Replies to them are off | Both are remembered as "seen" |
| First paid job | `payments.status = 'paid'` with a `booking_id`. Parts of a split payout do not change it | Read from the payment, so split payouts need nothing special |
| Job done, warranty | `bookings.current_stage = 'done'`, `completed_at`, `warranty_ends_at` | Clears after the later of the warranty date and the setting |
| Disputes | `claims` with `status` and `decision` (`refund_full`, `refund_partial`, `split`, `release_to_vendor`, `redo`, `close`); reopening and appeals put it back to open | Open pauses. Refund and price left decide the rest |
| Refunds, chargebacks | `refunds` (price and fee apart); `payment_fee_events` of kind `chargeback` | Either one after clearing takes the friend off again |
| Payout review | `payouts.review_status`, `payouts.frozen` | Must be finished |
| Wallets | `credit_wallets` per person and mode, moved only by `credit_ledger_apply`. 1 credit is 1 kobo. Entry type `earn` shows as "earned" and exists, but nothing uses it yet | All reward credit goes through it |
| Welcome credit | Once, when a vendor is approved, entry type `grant` | Untouched |
| Settings | `price_settings`, `admin_save_usage_setting`: super admin, bounds, reason, history, undo | A new group, "Plug Track" |
| Switches | `feature_switches`, `admin_set_feature_switch`: super admin and a reason | Two new switches, both off |
| Plans | `plan_quote` prices a plan and `plan_apply` starts one. A new plan invoice closes the old one | A discount and a free month go through these two |
| Usage history | `usage_rows`, behind the `usage_history` switch (off) | Gains the reward rows that move no credit |
| Notices | `notify` with a template row; in app and push. WhatsApp only through the template registry | In app and push only. No WhatsApp template, so the template list does not change |

## 3. Where the prompts leave a choice

1. **"Stored only as a hash" and "show the owner their full code" cannot both be done with a random code.** The code is made from its row's
   ID and a secret held in the database, so it can be worked out again for its owner and is stored nowhere. The lookup hash uses the
   same secret, so a leaked table cannot be used to find codes.
2. **Which track a friend counts on.** A person has one code and two tracks. The code carries the side its owner chose. It starts as the side they
   first opened, they can change it, and it affects later friends only.
3. **Step 1, "one free WhatsApp request".** A person with an account pays for requests from a plan allowance, then credit. So the reward is credit for one
   extra request (`buyer_extra_request`, ₦200 today), in the same wallet as the rest. The free first request for a new number stays as it is.
4. **Vendors have no Starter plan.** Vendor Pro is the only paid vendor plan, so vendor steps 4 and 5 use it.
5. **"Vests".** A reward appears as waiting when a friend is one stage away, with the real date, and is given when the friend gets there. The
   budget is counted when it first appears, and returned if it never vests.
6. **Clawing back credit already spent.** What is left is taken back. What was spent is written down as a debt that is never charged.
   Spending uses reward credit first, the oldest first, so "used" and "expired" are exact.
7. **A friend whose first job is reversed does not count again** with a second job. Otherwise one friend could be used to try many times.
8. **Step 6 while the draw is off.** The track has 5 steps, not a sixth that cannot be explained.
9. **The invite link needs a server.** The web app is only files, and only a server can set the cookie the prompt asks for. A small Cloudflare
   Pages Function under `/p/` does it. It runs for `/p/` addresses only. It needs one new secret, in two places, before `plug_referral_code_field` is switched on.
10. **"The first valid code wins" and "a typed code beats WhatsApp, which beats the link".** Before the number is verified, a stronger source
    replaces a weaker one, and among equal ones the first stays. After that only staff can change it.
11. **Limits per device.** No fingerprinting: the "device" is the random ID the sign-in page already uses, sent hashed.
12. **Step 3, "fee-waiver credit".** Wallet credit pays for requests, leads and the club, never for a booking or its fees. So step 3 gives ordinary
    credit and no screen says it pays a fee.
13. **A friend who drops out while others still count.** Steps are counted. If one of four active friends is reversed, step 3 stays, because three remain.

## 4. Risks seen while reading

- Reward credit can be spent on requests, so it costs AskAlert only what those requests cost. The free plan month and the plan discount are lost
  income. With the suggested values one person who finishes steps 1 to 5 gets about ₦6,500 in value, ₦4,000 of it off a plan or a free plan month. Three
  cleared jobs at a margin of about ₦2,800 bring ₦8,400. That is "under the margin", but not "well under". Admin will show it.
- `usage_history` is off, so nobody sees "earned" rows until it is on. Turn it on before Plug.
- The commission a vendor pays is never shown on a Plug screen or in a Plug function's answer.

## 5. Order and numbers

Migrations 481 to 491 and scenarios 563 to 578 for Prompts 159 to 163, in the order 159, 160, 162, 161, 163. Production is expected to be at 480.
Both switches start off, and with them off no new row is written, except the list of seen numbers, which must start now to be right later.
