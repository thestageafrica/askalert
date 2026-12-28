# Plans and credits

How paid plans work, what staff can change, and what is not built. Migrations 369 to 375. Nothing here is applied until
the owner applies it.

## How a plan works

- A plan is bought for 1 to 6 months at the same checkout as everything else. It never renews by itself.
- The monthly allowance starts again every month inside a longer term. Unused allowance is lost unless rollover is on.
- Buying the same plan again adds the months after the current end date. Buying after it ended starts now.
- Upgrading starts the higher plan now. The unused days of the old plan are taken off the price: days left times the
  price before VAT, divided by the days in the term, rounded down to a whole naira and never more than the new price.
- A lower plan starts when the current one ends. There is no refund.
- The price, discount and allowance are stored on each purchase, so later changes never touch it.
- Dates are Lagos dates.

## Settings (Admin → Pricing and plans, super admin only, reason of 10 characters or more)

| Setting | Default | What it does |
|---|---|---|
| Discount for 1, 2, 3, 4, 5, 6 months | 0, 5, 10, 10, 10, 10 % | Taken off before VAT |
| `renew_window_days` | 7 | The Renew link shows this many days before the end |
| `grace_days` | 0 | Days the plan keeps working after its end |
| `rollover` | 0 (off) | Unused allowance goes into the next month of the same term |
| `low_credit_requests` | 3 | Notice when credit covers fewer requests than this |

Finance and read-only staff can look. Operations and support cannot open the catalogue.

On a person's page a super admin can extend a plan by days, end it now, or change the credit. The older ways to give,
take or void credit and to end a plan now need a super admin too. Operations can still give a plan.

## Reminders

An hourly job, silent between 21:00 and 07:00 Lagos. 7, 3 and 1 days before the end and on the end date: an app notice,
a push and an email, each once. Notices at 80% and 100% of a monthly allowance, and for low credit, go to the app and
push only. WhatsApp is used for the end-date messages only: inside the 24-hour window, or through an approved template.
Emails need `RESEND_API_KEY` and `UNSUBSCRIBE_SECRET` on `process-jobs`; without them nothing is sent by email.

### WhatsApp templates to submit (drafts, not sent to Meta)

Both: category Utility, language English. Variables with samples: `name` Ada, `plan_name` Starter, `end_date`
12 Jan 2027, `plan_url` https://www.askalert.com/app/plan/. A vendor gets their own plan name (such as Vendor Pro) and
https://www.askalert.com/vendor/plan/ instead.

- `askalert_plan_ending`: Hi {{name}}, your AskAlert {{plan_name}} plan ends on {{end_date}}. It does not renew
  automatically. To renew, open {{plan_url}}. Reply STOP to stop messages.
- `askalert_plan_ended`: Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. To renew, open
  {{plan_url}}. Reply STOP to stop messages.

When Vendor Pro ends, the vendor moves to the Vendor Free plan with its own monthly lead alerts and chat messages. The app
notice and the email name that plan and its current figures.

## Chat messages after the allowance

Chat messages work like requests and leads: past the monthly allowance each one is taken from the credit of that side, and
sending stops only when credit does not cover the next one. The price is **Extra chat message after the
allowance** in Admin → Usage costs and limits, and a super admin can change it there. It is ₦0.05 (5 kobo) today. A change
applies to messages sent after it. Every other limit and retention period is on the same page; see
[EDITABLE_SETTINGS_AUDIT.md](EDITABLE_SETTINGS_AUDIT.md).

## Photos and voice notes

A text counts as 1 message, a photo as 3 and a voice note as 5. Only the sender is charged. Past the allowance, credit pays for each
message over it at the extra-message price. The three weights, the photos a month on a free plan (5), the photos a day (30) and the
longest voice note (60 seconds) are in Admin, Usage costs and limits. A plan can carry its own photo allowance and weights, and says
whether voice notes are allowed: only Buyer Starter and Vendor Pro. A vendor's text typed on WhatsApp is still free; a photo or voice
note from there is charged. A voice note that describes a request also needs a paid plan.

## Restoring a plan version

Admin → Pricing and plans → Plan versions lists the last 20 versions of each plan. **Restore this version** publishes the old
price and allowances as a new version (super admin, a reason of at least 10 characters, recorded in the audit log). It is for new
purchases only. A figure outside today's limits is refused, and an allowance the old version did not have keeps today's figure.
Wording, badge and order are not part of a version. For Buyer Starter and Vendor Pro, a version replaced before migration 379
has no known price (the price was a separate setting), so restoring it brings back the allowances and keeps today's price.

## Cost per request and wallet check

**Reports → Cost per request** (super admin and finance) shows requests, AI calls and WhatsApp messages by day and month, the
averages and the extra-request price. AI calls come from the call log, back to when it began. WhatsApp messages were not kept
against a request before migration 379, so they are counted from the day it is applied, as a number per request and day.
WhatsApp charges are not part of the cost shown.

**Wallet check** (super admin and finance) lists wallets whose balance is not the sum of their movements. It changes nothing.
Each look is recorded in the audit log, once every 10 minutes for each person.

## Existing plans

The migration adds the new details to existing subscriptions and changes no balance, allowance or date. This read-only
query counts them on the live project, before or after migration 370. It returns counts only:

```sql
select s.mode, count(*) as paid_plans,
       count(*) filter (where s.ends_at is null) as no_end_date,
       count(*) filter (where to_jsonb(s) ->> 'price_paid_minor' is null) as no_recorded_price,
       count(*) filter (where s.status = 'active' and s.ends_at <= now()) as end_date_in_the_past
  from public.subscriptions s
 where s.status::text in ('active', 'scheduled') and s.plan_id not in ('plan_buyer_free', 'plan_vendor_free')
 group by s.mode order by s.mode;
```

- **No end date:** always 0, because the table does not allow it. Any other number is a fault to report.
- **No recorded price:** a plan staff gave, or an old purchase that could not be matched to its payment. Before migration
  370 every plan counts here. The plan works as normal until its end date and renews at today's price; it only carries no
  value into an upgrade. Nothing to do unless that person upgrades and asks, when a super admin can add credit on their page.
- **End date in the past:** the person falls to the next paid plan or the free plan the next time the plan is read, or
  when the hourly job `askalert-plan-reminders` runs. Count again after an hour. If it is still above 0, the job is not running.

## Public plans page and landing page

Both read `public_plan_catalog` (signed-out visitors may call it) and show the same cards as the in-app compare page:
name, badge, description, feature lines, allowances, monthly price and the 1 to 6 month discounts, for buyers and vendors.
The price is the one checkout charges. Nothing is cached: the page reads the plans when it opens, when it comes back to the
front and every two minutes. If they cannot be read the page says so; it has no built-in price.

Still fixed in the code on those pages: headings and the questions and answers (no plan name or price in them), and the
order and labels of the allowance rows. The purchase names "Starter pass" and "Vendor Pro plan" on old invoices are also
fixed.

## Extra days on an upgrade

When the unused part of the old plan is worth more than the new plan's price, there is nothing to pay and the rest becomes
extra days: rest × days in the new term ÷ price of the new term, rounded down to whole days, in Lagos time. The upgrade screen
shows "Extra days from your old plan", and so do the emailed receipt and the plan history. A later upgrade counts these days as
well. Less than one day's worth adds nothing.

## Plan refunds

Started by a super admin or finance only, on the payment's page or on the user's page (finance cannot open user pages). The
buyer or vendor has no button. The rules are under Admin → Pricing and plans → Plan rules, set by a super admin:

| Rule | Default |
|---|---|
| Hours after purchase | 48 |
| Only while no request, lead or chat message was used from the plan | on |
| Not for a plan bought as an upgrade | on |
| Return the processing fee | off |

- Outside these rules only a goodwill refund is possible. Every refund needs a reason of at least 10 characters.
- The person gets the plan price with VAT, for the whole term. The processing fee is not returned. If the provider's charge
  was more than the fee the person paid, the difference is taken off the refund, so AskAlert never pays for it. With "return
  processing fee" on, the fee goes back too and the screen shows what AskAlert loses.
- The general refund setting for processing fees does not apply to plans.
- When second approval is on for payouts, a plan refund of the same threshold or more waits for a different super admin or
  finance person with a fresh authenticator code. The rules are checked again then. The plan runs until it is approved.
- On approval the plan ends at once, reminders stop, and the person falls to the next paid plan or the free one and is told
  in the app and by email. The money is then sent from Payments, under Refunds, like any other refund. Bought credit is not touched.
- A plan with a later one waiting behind it is refused: refund the later one first. A plan already over is refused.
