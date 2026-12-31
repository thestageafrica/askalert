# Restricting, suspending and closing accounts

Migration 538. The switch is `account_enforcement` in Admin, Settings, Features. It is **off**.

## The three modes

| Mode | What happens |
|---|---|
| Off | Staff can already record actions. Nothing is blocked and nobody is told |
| Preview (Admin, Appeals, "Is it switched on?") | The same, and Admin counts what would have been blocked |
| On | Actions block, and people are told |

An action recorded while the switch was off starts to block when the switch goes on. Look at the active ones first.

## What each action does

- **Restrict**: pauses the chosen features until a date. The rest of the app works.
- **Suspend**: the whole account, until a date or until staff restore it. **Ban**: the same, without an end date.
- **Restore**: ends every pause and closes an open appeal.

The database refuses a stopped account in one place, for every request, file and server function. An old sign-in gets the same answer. The person is also signed out everywhere, and after signing in again sees only the appeal screen.

## Who may do what

| | Super admin | Support | Operations, finance, read-only |
|---|---|---|---|
| Restrict | Up to a year | Up to 30 days | Look only |
| Suspend | Any time, or no end date | Up to 7 days | Look only |
| Ban, and undo a ban | Yes | No | Look only |
| Restore, remove a restriction | Yes | Yes, but not a ban | Look only |
| Answer an appeal | Yes | Yes, but not about a ban | Look only |
| Let the payouts of a stopped vendor go | Yes | No | No |

A staff account cannot be stopped. Take the staff role away first.

## Open bookings, refunds and payouts

Nothing is cancelled and no amount changes.

- **A buyer is stopped.** Their open bookings stay as they are. The vendor can still do the job, and what was paid stays paid. The buyer cannot confirm the work, chat or report a problem in the app, so staff do it for them. The list is on the user's page, under "Still open on this account". Refunds that were already asked for go on as usual.
- **A vendor is stopped.** New leads stop, and the vendor is not found in search or suggestions. Buyers who saved them see "Not available now". Open bookings stay, and staff call both sides: finish it, or refund it in the usual way. Payouts wait. They go on by themselves after Restore, or earlier when a super admin chooses "Let payouts go".
- Tell the other side yourself. The app does not say that someone was stopped.

## WhatsApp

A stopped person gets one notice for each decision, as the answer to their own message. After that we stay quiet: no chat is passed on and no request is made. STOP and START always work.

## To undo the migration

The rollback deletes the history, the appeals and the restrictions, and everyone gets full access again. Remove the files in the `appeal-photos` bucket in the dashboard first. Export the history if you need it.
