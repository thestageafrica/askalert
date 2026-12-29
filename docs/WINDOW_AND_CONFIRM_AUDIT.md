# WhatsApp window and "Confirm job done": what the code does today

Read on 29 December 2026 at commit 078f933, before anything was built. Migrations 481 to 504 are included. Production was not read.

## (a) Where the time of a person's last WhatsApp message is kept

**The one to use: `whatsapp_identities.last_inbound_at`.** One row per WhatsApp number (`phone_e164` is unique) or per WhatsApp user ID. It is
written by `whatsapp_identity_ensure` for every message the bot accepts, with the time Meta puts on the message, not the time we handled it.
The senders (outbox, booking, buyer and vendor deliveries, the chat relay) all decide "inside 24 hours" from this column.

There is a copy per chat, `threads.last_inbound_at`, for the staff desk. It is not used to decide what may be sent.

**Is it reliable per number? Yes, with these limits:**

| Limit | Effect | What is done about it |
|---|---|---|
| The write does not compare times. A message that Meta delivers late, after a newer one, moves the time back | We think the window closes earlier than it does. Nothing wrong is sent | Fixed in this work: the time only moves forward |
| With `WHATSAPP_REPLY_MODE=allowlist`, a message from a number not on the list is not recorded at all | The time stays empty for that number | Right as it is. The new card never shows for such a number |
| One account can have two rows: an old number and the verified one | The newest row may not be the number we write to | The new card reads only the row of the verified number |
| The senders stop a little early: the chat relay at 23 h 55 min, the bank messages at 23 h | The last minutes of a window may already count as closed | Left alone. The card counts the full 24 hours, as asked |
| `opted_out_at`, `blocked`, `unreachable` | The window can be open while nothing is sent | The card does not show for these |

The reply mode and the allowlist are secrets of the job runner. **The database does not know them**, so it cannot yet say who can get a reply.

## (b) The rule that shows "Confirm job done" today

There is no one rule. There are four:

| Place | Rule today |
|---|---|
| Home card "Is the job done? Confirm it" (`home-view.tsx`) | status is `paid` or `completed`, and no confirmed time |
| Bookings page (`bookings-view.tsx`) | the same words, copied |
| Request page, small card used when the booking panel cannot load (`request-detail-view.tsx`) | status is `paid`; or `completed` with no confirmed time |
| Booking panel and WhatsApp (`get_booking_plan`) | stage is `service` and the vendor has marked the job done. **This one is right** |

The notice "Is the job done?" is sent once, when the vendor marks the job done. It opens the request page, which shows the panel. But it stays in the list
after the job is confirmed.

### Root cause: three faults together

1. **The list never sends the confirmed time.** `buyer_list_requests` feeds the home page and the bookings page. Its booking part has only id, offer,
   vendor, status, amount and created time. No confirmed time and no started time have ever been in it. So on those two pages
   "not confirmed yet" is always true, and every `completed` booking shows the button for ever, however good its data is.
2. **The newer way to finish a job does not store the confirmed time.** `booking_advance_stage('done')` sets the stage, the status `completed`
   and `completed_at`, but not `buyer_confirmed_at`. Only the old function `buyer_confirm_job_done` sets it. So the button would show on the small card too.
3. **`paid` means two things.** The stage `service` is stored as status `paid`, before the start and also after it, so the three copied rules
   ask for a confirmation as soon as the buyer has paid.

There is also a trap behind the small card: it calls the old function, which sets the status to `completed` for a job that is only paid, and leaves the
stage at `service`. The booking then says Completed while the vendor is still working. No money moves by it, because payouts follow the stage.

### Did migration 498 or the notification work cause it?

No. Migration 498 and the notification work (504) changed neither `buyer_list_requests` nor `buyer_confirm_job_done` nor the three screens' rules.
The rule on the home and bookings pages came with commit a5a3eb5 (Prompt 110), and the list has lacked the time since it was written.

### The bookings you saw

I cannot read production from here. This read-only query shows them. Run it in the Supabase SQL editor; it returns no names.

```sql
select b.public_code, b.status, b.current_stage, b.started_at, b.vendor_marked_done_at, b.completed_at, b.completed_by, b.buyer_confirmed_at,
       (select string_agg(e.event_key, ', ' order by e.created_at) from public.booking_events e
         where e.booking_id = b.id and e.event_key in ('job_started', 'vendor_marked_done', 'job_confirmed_done', 'job_auto_confirmed')) as steps
  from public.bookings b
 where b.status in ('paid', 'completed') and b.buyer_confirmed_at is null
 order by b.created_at desc limit 100;
```

What to expect: a row with `completed` and `done` is fault 2 (the job was confirmed, the time was not stored). A row with `paid` and `service` is fault 3
(not finished; it should never have had the button). A row with `completed` and `service` was confirmed or marked with an old function.
