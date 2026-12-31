# Late payments: what to do

For super admins and finance. Works after migration 536.

A late payment is money that came in after its invoice closed: the buyer changed the split, the invoice expired, or the same payment was paid twice. AskAlert writes it down and tells you. It does **not** mark the invoice paid, move the booking or pay the vendor. So the money goes back to the buyer, and a person does that in Flutterwave.

## 1. "Money came in late for PAY-…"

You get one alert for each payment. If more money comes in for the same payment, the same alert comes up again.

1. Open the alert, or Admin, Payments, **Late payments**.
2. Press **Refund this in Flutterwave and record it**. The row shows the Flutterwave number and the amount.
3. In the Flutterwave dashboard, open Transactions and search for that number. Check that the amount and the time are the same, and that it was not refunded before.
4. Refund the **full** amount there.
5. Copy the refund number. Back in Admin, write it down with a short note and press **Record the refund**.

Step 5 sends no money. It only keeps who returned it, when, and the number. The buyer's invoice then says "We have returned it."

- Do not record a refund before it is made in Flutterwave.
- Never write a bank account number as the reference. The page refuses ten digits in a row.
- If the reason is "Another payment for the same part of the booking was already paid", return this one, not the other one.
- If you cannot find the number in Flutterwave, look at the test or live switch of the dashboard first. Then ask a super admin. Do not send money another way.

The buyer was told: "We received it and will return it." We promise no time, so give none in chat either.

## 2. "A booking was paid twice: PAY-…"

This should not happen any more. If it does, two payments for the same part of one booking are both marked paid. All payouts of that booking wait.

1. Admin, Payments, **Late payments**. The booking is at the top with both payments.
2. Open both payments and see which one is extra. It is normally the newer one.
3. Refund the extra one in the normal way, from its payment page. Wait until the refund is sent.
4. Check in Payouts that only one payout, or one set of parts, is left for the booking.
5. Back in Late payments, press **Clear this**, write what you did, and press **Clear and let payouts go on**.

Clearing pays nobody. The payouts then follow their normal rules again. A transfer that Flutterwave already had when the second payment came in cannot be stopped here.

## 3. When a buyer says "I cannot change my payment"

Before a payment is replaced, AskAlert asks Flutterwave whether the old payment page was paid, and closes that page.

| The buyer sees | Meaning | Do |
|---|---|---|
| "We could not check your last payment with Flutterwave, so nothing changed." | Flutterwave did not answer | Ask them to try again in a minute. The old payment is still good |
| "This was already paid, so nothing changed." | The old page was paid. That payment counts | Nothing. The booking moves on |
| "Your payment came in after this invoice closed. We received it and will return it." | The old invoice was closed and then paid | Part 1 above. A new invoice can be made at once |
| "Your payment page is still opening." | Two taps, or two phones, in the same moment | Try again in a moment |

A pending bank transfer does not count as paid. If its money comes in later, it is a late payment.

## 4. Test the end time of a payment page (once, before this goes live)

AskAlert asks Flutterwave to end each payment page after 60 minutes, or with the invoice when that is sooner. The Flutterwave documents describe two fields for this and do not agree on where the second one goes, so test it with the **test** key. No real money moves.

1. In PowerShell, put the test key in this window only. It starts with `FLWSECK_TEST`:

   ```powershell
   $key = Read-Host "Test key"
   ```

2. **Test one, the length of the visit.** Ask for a page that ends 2 minutes after it is opened:

   ```powershell
   $body = @{ tx_ref = "endtest-" + (Get-Date -Format yyyyMMddHHmmss); amount = 100; currency = "NGN"; redirect_url = "https://www.askalert.com/"; customer = @{ email = "test@example.com" }; configurations = @{ session_duration = 2 } } | ConvertTo-Json; Invoke-RestMethod -Method Post -Uri "https://api.flutterwave.com/v3/payments" -Headers @{ Authorization = "Bearer $key" } -ContentType "application/json" -Body $body | ConvertTo-Json
   ```

   You must see `success` and a link. Open it at once and leave it open for 3 minutes. **Good:** the page says that the time is over.

3. **Test two, the end time.** Ask for a page that ends 2 minutes from now, written in UTC:

   ```powershell
   $body = @{ tx_ref = "endtest-" + (Get-Date -Format yyyyMMddHHmmss); amount = 100; currency = "NGN"; redirect_url = "https://www.askalert.com/"; customer = @{ email = "test@example.com" }; link_expiration = (Get-Date).ToUniversalTime().AddMinutes(2).ToString("yyyy-MM-ddTHH:mm:ss") } | ConvertTo-Json; Invoke-RestMethod -Method Post -Uri "https://api.flutterwave.com/v3/payments" -Headers @{ Authorization = "Bearer $key" } -ContentType "application/json" -Body $body | ConvertTo-Json
   ```

   Open the link at once, then open it again after 3 minutes.

   | You see | Meaning |
   |---|---|
   | It works at once, and not after 3 minutes | Flutterwave reads the time as UTC. Our pages then end up to an hour late by this field, and test one is what ends them on time |
   | It does not work at once, or the request is refused | It reads the time as Lagos time. That is what AskAlert sends. Good |
   | It still works after 3 minutes | The field does nothing. Test one must be good |

4. Write down both results. If **both** tests leave the page open, payments still work and an old page is still closed before a change, but tell the developer before you deploy.
5. Close the window. The key is gone with it.

If Flutterwave refuses the fields, AskAlert asks again without them, so buyers can still pay. Staff then see an alert with the code `link_end_time_refused`.
