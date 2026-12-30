# Test: the "Confirm job done" button

After migration 505 is live. The button shows **only** when the vendor has said the job is done and the buyer has not answered yet.
The server decides it, in `booking_can_confirm`. No page decides for itself.

## 1. Find the bookings (read only)

Supabase, SQL editor. Put the email of your test buyer in the second line. It reads and changes nothing. The result holds booking codes
and states only, no names.

```sql
with me as (
  select id from auth.users where lower(email) = lower('PUT THE TEST BUYER EMAIL HERE')
), b as (
  select b.*, public.booking_can_confirm(b.id) as button,
         exists (select 1 from public.claims c where c.booking_id = b.id and c.status in ('open', 'under_review')) as disputed
    from public.bookings b join me on me.id = b.buyer_user_id
)
select public_code as booking, current_stage as step, status,
       started_at is not null as started, vendor_marked_done_at is not null or completed_by = 'vendor' as vendor_says_done,
       buyer_confirmed_at is not null as confirmed, disputed, button as button_must_show,
       case when button then 'C. Button on all three pages'
            when disputed then 'E. In dispute, no button'
            when current_stage = 'done' then 'D. Completed, no button'
            when status::text in ('cancelled', 'refunded', 'expired') then 'F. Closed, no button'
            when started_at is not null then 'B. Started, no button'
            when current_stage = 'service' then 'A. Paid, not started, no button'
            else 'Not paid yet, no button' end as case_to_check
  from b order by case_to_check, created_at desc;
```

If a case is missing, make it with a test vendor: pay a test booking (A), press "Start job" (B), press "Mark done" (C), confirm (D).

## 2. Look at each one as the buyer

Three pages: the home page `/app/`, `/app/bookings/`, and the request page you reach from the booking.

| Case | Home page | Bookings | Request page |
|---|---|---|---|
| A. Paid, not started | No "Is the job done?" card | The step says paid. **No button** | No button |
| B. Started | No card | The step says it has started. **No button** | No button |
| C. The vendor says it is done | The card "Is the job done? Confirm it", with "Confirm" | **"Confirm job done"** | **"Confirm job done"** |
| D. Completed | No card | "Completed". **No button** | No button |
| E. In dispute | No card | "Disputed". No button | No button |
| F. Cancelled or refunded | No card | Closed. No button | No button |

## 3. Confirm one

1. Open case C in two tabs: the home page and the bookings page.
2. Confirm on the bookings page. It says "Thanks. The job is confirmed." and the button goes at once.
3. Go to the other tab and press "Confirm" there. It must **not** confirm twice. It says the booking has just changed, or that it could not confirm.
4. Reload both. No card and no button. `/app/notifications/` says "Nothing left to confirm".
5. Run the query again. That booking is now `confirmed = true`, `button_must_show = false`.

## 4. It is wrong if

- the button shows on A, B, D, E or F, or `button_must_show` differs from the page: send the booking code and a screenshot;
- case C has no button after a reload.

This test confirms a real test booking, so the vendor's payout for it goes to the queue as always. Do not release it if the payment was a test.
