# Test: a photo from WhatsApp to WhatsApp

After the second round is live. What the test shows: the words go first, the picture follows only after the check, and nothing refused is ever sent.

## What you need

- **Phone V:** a test vendor on a **paid** plan. Phone V sends. The sender's plan is the one that counts.
- **Phone B:** a test buyer with an open chat with that vendor.
- Both numbers on the allowlist. Admin, WhatsApp rollout, must still say `allowlist`. No other person is touched by this test.
- A computer with Admin open as Super admin, and the AskAlert app open for both people.
- Do it between 08:00 and 20:00. In quiet hours messages wait until the morning.
- **Phone B must not have written to AskAlert in the last 24 hours when you start.** That gives you the closed case first, without waiting.
  Phone V must have written today: send "Hi" from it.

## Turn on for the test

| Where | What | For the test | After the test |
|---|---|---|---|
| Admin, Settings, Features | `chat_media_into_whatsapp` | **ON** | **OFF**, at once |
| Admin, Usage costs and limits, "Photos before payment" | Every photo goes to staff | Leave it. It is how it starts | The same |
| The same page, "Largest WhatsApp image taken in" | 5 MB | 1 MB, **for step 7 only** | **5 MB** |

Write down the time you turn the switch on. While it is on it works for every number on the allowlist, so do the test in one go. `chat_photos_vendor` must
be on, as it is today. Do not change `WHATSAPP_REPLY_MODE`, and do not touch `chat_image_text_check`.

## The steps

"Swipe" means: on Phone V, swipe a message of this chat to the right and send the photo as the answer. That tells AskAlert which chat it is for. In step 1
use the Reply button, or choose the chat when asked.

| No. | Do this | Phone V (sender) | Phone B (receiver) |
|---|---|---|---|
| 1. **Window closed** | Phone V sends a photo with the words "Test one". Approve it in Admin, Media being checked | "We received your photo. It is being checked…", then "Your photo was delivered." | **Nothing on WhatsApp**: no words, no picture. In the app: the words at once, the photo after approval, and a notice. (If Meta has approved `askalert_chat_media` by then, one short template comes. That is right too) |
| 2. Open the window | Phone B sends "Hi" to AskAlert | Nothing | An answer from AskAlert |
| 3. **Words first** | Phone V sends a photo with the words "Test two". **Do not approve yet** | "We received your photo. It is being checked…" | At once: "Question from …", the words "Test two", and "A photo with this message is being checked. It comes here once it is checked." No picture |
| 4. **After approval** | Approve it in Admin | "Your photo was delivered." | One picture, with "… sent a photo." and "Test two" under it. Swipe it and answer "OK": the answer lands in this chat |
| 5. Photo without words | Phone V sends a photo with no words. Wait a minute, then approve | The same two messages as above | Nothing until you approve. Then one picture with "… sent a photo." |
| 6. **Refused** | Phone V sends a photo with the words "Test three". Refuse it in Admin, "contact details" | **Nothing more on WhatsApp.** In the app: "Photo not accepted", with "it shows contact or payment details" | The words "Test three" and the "being checked" line, because words go first. **Never the picture**, and nothing that says why |
| 7. **Too big** | Set the limit to 1 MB. Phone V sends a sharp photo, over 1 MB, with the words "Test four". Set the limit back to 5 MB | "Your photo was not sent: the file is too large." | Nothing: no words and no picture. Nothing in Admin either |
| 8. From the app | As the vendor, send a photo with the words "Test five" from the **app**. Approve it | Nothing on WhatsApp | The words, and "This message has a photo. Open the app to see it." Never a picture |

About step 7: WhatsApp makes photos smaller before it sends them, so a photo over 5 MB almost never arrives. That is why the limit goes down for the test. If your
photo still passes, it was under 1 MB: take one of grass or a crowd in good light.

## Turn off again

1. Settings, Features: `chat_media_into_whatsapp` **OFF**.
2. "Largest WhatsApp image taken in": **5 MB**.
3. Check both, read only:

```sql
select 'switch' as what, enabled::text as now from public.feature_switches where key = 'chat_media_into_whatsapp'
union all select 'largest image, MB', value_minor::text from public.price_settings where key = 'whatsapp_image_mb';
```

It must say `false` and `5`.

## Look for these faults

- a picture on Phone B **before** you approved it, or after you refused it: turn the switch off at once and tell me;
- the same picture twice;
- a picture with a phone number or an account number on it that you did not see in Admin;
- in Supabase, the logs of `process-jobs`: any error at the time of a step.

Read only, the last messages of the test, with no text and no number:

```sql
select created_at, split_part(idempotency_key, ':', 1) || ':' || split_part(idempotency_key, ':', 2) as what, payload ->> 'kind' as kind, status
  from public.whatsapp_outbox where idempotency_key like 'relay:%' and created_at > now() - interval '2 hours' order by created_at;
```
