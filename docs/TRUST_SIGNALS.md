# Trust signals, flags and automatic actions (migration 539)

Three switches, all off: `trust_enabled` (collect and rank), `trust_enforce` (act), `trust_auto_suspend` (suspend by itself).
With only the first one on, the Trust center shows what **would** have happened and nothing is blocked.

## What is written, and when

| Moment | Who writes it |
|---|---|
| Sign-up and sign-in | `account-security` (action `status`), once a day for each sign-in. The first one of an account under an hour old counts as the sign-up |
| Failed sign-in | `auth-sign-in`, counted on one row a day for each address |
| Bank account hash | `vendor-bank`, when the account is confirmed |
| WhatsApp number check, payment, bank change, Plug invitation and reward, Prize Draw ticket, payout | database triggers; the device and network come from the person's last sign-in |

The same thing on the same day is one row. **Expected rows:** about 1.2 for each person who signs in that day, plus one for each payment, ticket, reward and payout. With 1,000 people a day that is about 1,300 rows, or some 0.4 MB with indexes.

## Rules

Thresholds, severity, score and action are in Admin, Trust center, Trust settings (super admin only). A rule about a network can only show, never act. Critical and suspending belong to one rule only: a new account on the device of a closed one, with a second strong signal (same bank account, identity check or card).

## Actions, weakest first

1. Show to staff. 2. Block sign-in from one address for an hour. 3. Ask for the second step again. 4. Plug and Prize Draw rewards wait. 5. Pause one feature for a day. 6. Suspend for 7 days.

Rewards that wait stay as they are and open by themselves after a release, with the same amount. Prize Draw tickets are kept; while a person is under review they are left out of the list, and the list waits up to three days after closing for staff.

## Jobs

`askalert-trust-run` every 10 minutes: only people with something new since the last run, at most 500. It stops at once while the switch is off.
`askalert-trust-cleanup` every night: removes the address after 30 days and the row after 12 months, 20,000 rows at a time.

## Limits

- Sign-up goes from the browser straight to Supabase Auth, so an address cannot be blocked there, only at password sign-in. The sign-up is still seen and ranked.
- Cloudflare gives the country. It does not give the network name on our plan, so that column stays empty.
- Clearing the browser's storage gives a new device ID. The rules therefore also look at bank accounts, identity checks, cards and numbers.
