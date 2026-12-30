# User IDs, and why "Plan & usage" fails

Read before Prompt F was built (30 December 2026). Checked on a test database at migration 514. Nothing was read from production.

## (a) What is "BY-00001"

- **Made in** migration 297. A trigger, `zz_set_record_code`, gives it when a row in `profiles` is created: `BY-` and the next number of
  `buyer_code_seq`, six digits. Stored in `profiles.public_code`. The trigger puts the old value back if anyone changes it.
- **It is not per role.** Every account gets one, also a person who only sells and every staff member. "BY" says buyer, but it only means "row in profiles".
  A vendor also has `VN-…` on the vendor record. So one person can have two codes today, and neither is the person's.
- **It is a running number.** It tells whoever reads it roughly how many accounts exist and how old this one is.
- **Who sees it:** staff only. No page of the buyer or vendor app shows it.
- **What depends on it:** nothing that decides anything. It is used
  1. as a label: `record_code`, `admin_record_codes`, `admin_short_code`; the screens Users, Payouts, Usage and the payment page;
  2. in the search of Users, Payments and Payouts, where staff type a code;
  3. beside the recruiter in Recruiter rewards, the group members in Ivy Club, and the people in the payout approvals.
- `BK-…` (bookings) and `VS-…` (visits) come from the same place. They are records, not people, and stay as they are.

**So:** it can stop being shown. It stays in the table, is labelled "old code" on the user page in admin, and the search keeps finding it.

## (b) Why "Plan & usage" fails

**The function:** `public.get_plan_state_for_user(p_user_id, p_mode)`.

**The exact subquery**, inside the "usage" it returns:

```sql
'whatsappFreeAsks', coalesce((
  select free_requests_used from public.whatsapp_identities where user_id = v_uid
), 0)
```

**What triggers it is two WhatsApp numbers on one account, not two plan rows.** `whatsapp_identities` has one row for each number, and nothing says one per person.
Someone who linked a second number, or changed numbers, has two rows. Then this returns two values where one is allowed.

Tried on the test database:

| Data | Result |
|---|---|
| No plan row | Works. It makes a free one |
| Two active plan rows in one mode | Cannot exist: `subscriptions_one_active_per_mode_idx` refuses the second. Old, waiting and upgraded rows are read correctly |
| One WhatsApp number | Works |
| **Two WhatsApp numbers** | **"more than one row returned by a subquery used as an expression"**, for buyer and vendor |

**Introduced by** migration `20260397000001_fix_wa_capture_usage_reset`. Migration `20260406000001_admin_users_plans_p120` copied it and opened the function to staff,
which is when the admin page began to use it.

**It is worse than the admin page.** The WhatsApp worker asks the same function for a person's plan before it takes a request (`loadPlanState`). When it fails, the
worker logs `load_plan_state_failed` and goes on as if the person has **no plan**. So a paying buyer with two linked numbers can be treated on WhatsApp as someone on no plan.
The fix in the database repairs both.

**Why 14 errors.** Nothing retries by itself: not the page, and not the Supabase library, which does not repeat this kind of call. The page calls the function twice each time it opens, for buyer and for
vendor, also for a person who does not sell. It calls it again after every "Grant plan" and "Reset usage". 14 lines are seven openings in one browser
session. I cannot see from the code which ones. The page also had no Retry button, so opening it again was the only way to try.

**One more thing.** The function gives a free plan to a person who has none, also when staff only look. It does that for the vendor mode of people who never sold.

The Plug discount is not read by this function. It is kept in its own table, and shown by the plan page (`my_plan_hub`).

## (c) Where a person is shown today

### Buyer app, to the person themselves

Account menu and top bar, `/app/menu/`, `/app/account/`, Plan and usage (`/app/plan/`, `/app/usage/`), Ivy Club, the contact and help pages. **These get the ID.**

### Vendor app, to the person themselves

Vendor menu, `/vendor/account/`, `/vendor/profile/`, plan and usage, contact and help. **These get the same ID.**

### To the other person

Chats, quotes, vendor cards, booking panel and timeline, invoices, "Vendors you have used", reviews, leads, the vendor's public page. **The ID must never be in these answers.**
The app reads them through functions that build their answer field by field, and `profiles` can be read only by its owner, so a new column does not reach them by itself. A scenario checks it.

### Admin

| Page | What names the person now |
|---|---|
| Users, user page | Name, email, masked number, `BY-` |
| Vendors, vendor page | Business name, owner |
| Requests, request page, Needs a match | Buyer card, vendors asked |
| Bookings, inspections | Buyer and vendor |
| Payments, Payouts, release queue, bank checks, refunds, approvals | Buyer, vendor, staff. Finance sees "Hidden" for names outside the staff |
| Disputes: inbox, issues, claims, visits, appeals, chat reports, mistakes | Both sides |
| Visit photos, Media being checked, Profile photos, Ratings | The person of the photo or review |
| Messages under review, Chat viewer, Live WhatsApp | Both sides, or a masked number |
| Ivy Club members, businesses, shipments, claims, requests | Short code or business name |
| Plug Track, Prize Draw | Code or ticket |
| Recruiters, Usage, Testers | Code |
| Audit log | Actor and target, by name or by the start of the internal id |
| Staff notices | Some name a person |

### Downloads

| File | People in it |
|---|---|
| Admin, Ivy Club members and interest lists | Internal ids, no names |
| Admin, Plug Track | Codes |
| Admin, Payouts | Vendor code, no name |
| Admin, VAT and fees, recruiter totals, areas | No people |
| Buyer usage, vendor earnings | Only the person's own |

## What follows from this for the build

1. One column on `profiles`, one place that gives the code, and a list of every code ever given, which outlives the account.
2. Admin already has one lookup that turns many internal ids into codes at once (`admin_record_codes`). The new ID goes through the same kind of lookup, so 30 functions do not have to be changed.
3. Finance may see the ID. It is not a name.
