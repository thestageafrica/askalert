# Chat media flow

How a text, a photo and a voice note travel between a buyer and a vendor. The first part is what happened before
migrations 403 to 414. The second part is what happens now.

## Before

| From | To | Text | Photo | Voice note |
|---|---|---|---|---|
| App | Other side's app | Shown at once | Shown after the scan | Not possible |
| App | Other side's WhatsApp | Sent as a message, inside the 24-hour window | Only the caption, or the word "Photo". Nothing said there was a photo to open | Not possible |
| WhatsApp | Other side's app | Shown at once | **Lost.** Only the caption arrived | **Lost** |
| WhatsApp | Other side's WhatsApp | Sent as a message | **Lost.** Only the caption arrived | **Lost** |

### The three faults and their causes

1. **Photos were dropped in both directions.** There were two separate stores. A photo from WhatsApp went into
   `message_media`, which only the staff desk and new requests read. The app chat reads `chat_attachments`. Nothing joined the
   two. In the other direction, `chat_submit_photo` sent the caption (or the word "Photo") through `conversation_send`, and the
   WhatsApp notice was built from that text alone.
2. **The sender was told it worked.** The WhatsApp processor took the caption out of the photo message and relayed it as an
   ordinary text. The text was delivered, so the answer was "Sent to ... ✓". The photo itself was never mentioned.
3. **"Support chat closed. Send menu to continue."** A chat held for the AskAlert team ends after 12 hours without staff
   activity, and the next message that reaches that check says so. The Reply button is answered before the check, and so is
   typed text, so neither one ended the hold. A photo without a caption has no text: it skipped every step that knows about
   an open reply, reached the check, and ended the old support hold in the middle of a vendor chat. After that it fell
   through to the menu.

The virus scan for WhatsApp media was also a placeholder that always answered "clean".

## Now

One copy of every photo and voice note, in `chat_attachments`, whichever way it came in.

1. **Arrives.** From the app through `chat_start_photo` and `chat_submit_photo`. From WhatsApp the processor first works out
   which chat it is for (the open reply, the message swiped, or the one active chat; it asks when there are two), and asks the
   database whether this person may send it. A voice note from a free plan stops here: nothing is downloaded.
2. **Stored.** The file goes into the private `chat-media` bucket, the message is written, and the sender's plan or credit is
   charged. Only now does WhatsApp answer, and it says "being checked", not "sent".
3. **Checked** by the `scan_case_photo` job: real file type, virus scan, then the scanner service (`apps/scanner`)
   draws the photo again (at most 1600 px, first frame only, no location or camera data), makes the 400 px copy and looks for a
   QR code; for a voice note the transcript with contact details masked.
4. **Delivered, sent to staff, or not accepted.** The sender is told which. On delivery the other side gets an app notice and,
   on WhatsApp, a text with a link to the chat.

| State | What the sender reads | Other side |
|---|---|---|
| Waiting for the scan, or for staff | Being checked | Sees that something is being checked |
| Delivered | Delivered | Sees the photo, or reads the transcript |
| Not accepted | Not accepted, with a plain reason | Sees nothing to open |

A caption is an ordinary chat text: masked and relayed at once.

### Voice notes

Voice notes come from WhatsApp only. Before the booking is paid the other side reads the transcript and cannot play the audio.
After payment the audio plays in the app. If there is no transcript, staff write one or refuse the note.

### Where a photo waits for staff

Admin, Media being checked. Before payment, the setting **Photos before payment** (Usage costs and limits) decides: every photo
(where it starts), or only flagged photos and a random sample (20 in 100 to start). A photo that could not be drawn again or
looked at always waits, after payment too. A flagged photo has a QR code, or the text check (switch `chat_image_text_check`, off)
found a number, an account or a link.

**What this does not catch.** QR detection is not certain: a small, blurred or decorated code can be missed. And while the text
check is off, a phone number written on a photo is not caught automatically. Only a person looking at the photo catches it.

## WhatsApp to WhatsApp (migration 508, switch `chat_media_into_whatsapp`, OFF)

With the switch off, everything above stays as it is. With it on:

| Case | The other person's WhatsApp | In the app |
|---|---|---|
| Photo with words, sent from WhatsApp | The words at once, with "A photo with this message is being checked. It comes here once it is checked." | The words, and "being checked" |
| It passes, by itself or by staff | One picture with the caption, if their window is open | The photo and a notice |
| Their window is closed | Nothing. `askalert_chat_media` goes only when our list **and** Meta say it is approved | The photo and a notice |
| Photo sent from the app | The words with "This message has a photo. Open the app to see it.", or, with no words, the usual notice with a link once it has passed. No picture | The photo and a notice |
| Not accepted | Nothing, on either side | The sender gets the notice "Photo not accepted" with the reason |
| Our copy is over 5 MB, is a WebP, or could not be drawn again | The usual notice with a link, no picture | The photo and a notice |
| The sender is on the free plan (the rule this switch always had) | As for a photo from the app | The photo and a notice |

**Never the original.** `chat_attachments.copy_bytes` is written only after the scanner's own copy has replaced the stored file. While it is empty, no
picture goes. Words already sent cannot be taken back if the photo is refused later.

A WhatsApp sender who has no account has no app to read a refusal in, so they are still answered in their own chat with AskAlert.
