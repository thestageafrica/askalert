# When a vendor's document expires

A description and a proposal. Nothing here is built.

## Today

**Where the date comes from.** The vendor may type an expiry date beside a document in the sign-up form. It is optional. The date goes in
`vendor_documents.expires_at`. Nobody reads the date from the document, and staff cannot correct it. A document with no date never expires.

**What reads it.**

| Moment | What an expired document does |
|---|---|
| The vendor sends the application | It does not count. If it is a required document, the application is not complete |
| Staff approve the vendor | It stops the approval, until a newer copy of the same document is there |
| Staff match a request by hand (off, migration 513) | A service that needs a licence cannot be sent to this vendor. The reason says a document is missing |
| Admin, the vendor's files | "Expired", or how many days are left, from 30 days before |
| The vendor opens the sign-up form | "Runs out in 12 days. Upload a new one before then.", or "Expired. Remove it and upload a current copy." |

**What happens after approval: nothing.** No timer looks at the date. An approved vendor whose licence ran out stays approved, keeps the
"Verified vendor" mark, and keeps getting leads from the automatic matching. It does not look at documents again. Staff see it only if they open that vendor's files.

**What the vendor is told: nothing.** The date field in the sign-up form used to say "We remind you before it runs out." That line was removed on 30 December 2026: nothing sends that
reminder. There is no notice in the app, no push, no email and no WhatsApp message. The line in the sign-up form
is there only for someone who opens that form.

**The WhatsApp template.** `askalert_vendor_document_expiring` is live in Meta, and no code uses it. Its text is: "Hi {{1}}, your {{2}} on
AskAlert expires on {{3}}. Upload a renewed copy to keep receiving leads." The last sentence promises something that is not true today: a vendor
who uploads nothing still gets leads. Do not use the template before rule 3 below is decided.

## Proposal

**1. Who is reminded.** Approved vendors, for the newest usable copy of each document that has a date. Not for work samples and photos of a face.

**2. When.** 30 days before, 7 days before, and on the day. One message for each step and document, never repeated. Several documents on
one day make one message. A new copy stops the reminders for the old one.

**3. After the date.** Your decision:

| Choice | What it means |
|---|---|
| A. Remind only | The vendor stays as they are. Staff get a list. Safe, but a licence can be out of date for months |
| **B. Pause only the services that need that document, after 14 more days (my advice)** | The vendor keeps the others. A new copy, checked by staff, brings the service back. Open jobs and payouts are not touched |
| C. Pause the whole account | Simple, but it stops a cleaner because of an electrician's licence |

**4. How they are told.**

| Way | When |
|---|---|
| App | Always, under "Account", with a link straight to the upload |
| Push | At 7 days and on the day. Not in quiet hours |
| Email | At 30 days and on the day, unless they turned account emails off |
| WhatsApp, a normal message | Only while their 24-hour window is open |
| WhatsApp, the template | Only when the window is closed, Meta shows it as approved, our copy of the text is the same, and rule 3 is B or C, so that the words are true. Never in reply mode `allowlist` to someone not on the list |

The message names the kind of document ("your licence") and the date. Never the file name or a number on the document.

**5. Staff.** A list "Documents that run out", by date, on the vendors page, and a number in the menu. Staff can correct a wrong date, with a reason in the audit log.

**6. A way to upload.** An approved vendor needs a page to replace one document, outside the sign-up form. The old copy counts until the new one is accepted.

**7. A switch**, off, `vendor_document_reminders_enabled`, and settings for the days (30, 7, 0) and the 14 days.

**First run.** On the day the switch goes on, a vendor with a document that already ran out gets one message, not three, and the 14 days start then.

Size: one migration, one small page for vendors, one list for staff, one scenario. Nothing in payments.

## To decide

0. Done on 30 December 2026: the hint "We remind you before it runs out." was taken away. Put it back only when the reminder is live.

1. Rule 3: A, B or C.
2. Whether a licence must have a date. Today most may have none, and then no reminder is possible. I would make it required for documents of the kind "licence".
3. Whether the template text stays, or gets a new version without the promise.
