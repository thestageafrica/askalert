# Plug Track and Prize Draw: attestation (Phase 16, Prompts 159 to 166)

Written on 29 December 2026. Everything here was checked on a local test database and in unit tests. Nothing was pushed, deployed or
applied, and no live service was used in a test. **Both parts are off: `plug_enabled`, `plug_referral_code_field` and
`prize_draw_enabled` are false after the migrations.**

## 0. Open items for the owner

The Prize Draw must stay off until 1 to 6 are answered. The database refuses to switch it on, or to make a draw live, until a legal
sign-off is recorded.

| # | Item | Who |
| --- | --- | --- |
| 1 | The lawyer's written answer on lottery and promotion rules | Lawyer |
| 2 | Whether a permit is needed, for example from the National Lottery Regulatory Commission or the advertising regulator | Lawyer |
| 3 | Tax on prizes: who pays it and what must be filed. The app has a note field for it and works nothing out | Accountant |
| 4 | The terms text. The editor offers a draft with gaps in square brackets. The page says "DRAFT FOR LAWYER" until sign-off | Lawyer |
| 5 | Whether a free-entry route is required. It is built, and off for each draw | Lawyer |
| 6 | Who funds the prize. The prize is not part of the Plug budget | Owner |
| 7 | Privacy wording: the card mark, the hash of numbers with no end date, the 18+ tick, winner details. See `LEGAL_WORDING_NEEDED.md` | Lawyer |
| 8 | The manual pilot in section 3 has not been done. It needs a test project and people | Owner |

### Limits to know about

- **The public number.** The server checks that drand's answer is for the announced round, that the drand network signed it (BLS,
  scheme bls-unchained-g1-rfc9380, with the public key of the sealed chain) and that the number is the SHA-256 of that signature. A
  number that fails any of these is not used. If both drand servers answer, they must agree; if only one answers, that one is used.
  The library is @noble/curves 1.9.7 (MIT). Anyone can compare the number with api.drand.sh.
- **What this proves.** The seed is fixed and its hash published before the first ticket, and the public number does not exist when the
  tickets freeze. So nobody can choose the result through the app. A person with direct access to the production database is outside
  this proof: they could read the seed. They still could not know the public number in advance.
- **A draw without the public number** ("reduced verifiability") can be known in advance by someone who has read the seed. It needs
  three failed tries, one hour, a super admin and a reason, and the results page says so for good.
- **Winner details** are locked by the Edge Function `prize-details` before they reach the database. The key is the Edge secret
  PRIZE_WINNER_KEY and is not in the database, so a copy of the whole database does not open them. Someone who holds both the
  database and the Edge secrets can. Only a super admin who entered a code in the last 10 minutes can open them, and each time is
  recorded.
- **WhatsApp.** A winner is told in the app and by email. No WhatsApp message is sent: there is no approved template for it.
- **Cash.** Staff pay by hand and record the amount, bank reference and tax note in `prize_fulfilments`. The app moves no money and no
  wallet changes. It is a separate record and does not appear in the finance ledger pages.
- **The copy check** reads the web, admin and email sources. It does not read the notices written inside SQL.

## 1. Proof, by part

Scenario files are in `tools/verify/scenarios`.

| Part | What was shown | Proof |
| --- | --- | --- |
| Tables, settings, switches off | Every table is closed to users; settings have bounds; the way back leaves nothing | 563 |
| Codes and invite links | A code is stored nowhere, only its hash | 564, 574, `plug-code.test.ts`, `invite-link.test.ts` |
| Track steps and vesting | A friend moves joined, active, first job paid, cleared. A reward waits for the later of the warranty and the setting | 565, 566 |
| Taking back | Refund, chargeback and a lost dispute reverse the friend and the reward. Spent credit is never charged | 567 |
| Limits and budget | Monthly and lifetime limits; no reward passes the budget | 568 |
| Plan rewards | The plan discount and the free month go through the normal plan invoice | 569 |
| Stop switch | It stops new rewards and keeps earned ones | 576 |
| Referral code attribution | First valid code wins, typed beats WhatsApp beats link, fixed once the number is verified, `JOIN <code>` | 570 to 573 |
| Abuse controls | Own code, same card, bank or identity, bursts and shared networks go to a staff review | 577 |
| Vendor invites and "Book me" | A vendor's own customer goes to that vendor only | 578 |
| Admin console | Roles, reasons and the record of each change | 575, 576, 579 |
| Campaigns and go-live | Live is refused without sign-off, terms, a scanned picture or the seed; a picture the scanner refuses cannot be used; staff cannot change tickets or a winner | 580 |
| Tickets | The tick, five friends for one, the cap, each friend once; taken out on a refund, a lost dispute or a job that became too small; the freeze | 581 |
| The draw | Two super admins; second run refused; the result worked out again from the published values with separate code; zero tickets; reduced fallback | 582 |
| Giving the prize | Passing on by the same rule; encrypted details opened with a reason; handover needs a clean photo; cash recorded once | 582 |
| Screens and wording | Real end date, ticket count, no win or loss words, 18+ tick; the copy check fails on a banned word | `prize-card.test.tsx`, `prize-draw-desk.test.tsx`, `plug-track.test.tsx` |

## 2. Test output

Run on 29 December 2026 on a fresh copy of a local test database with every migration up to 496.

```
scenarios 563 to 582 without 568   102 passed, 0 failed
scenario 568 (own copy)              6 passed, 0 failed
scenarios 360, 92, 562, 363, 77     37 passed, 0 failed
scenario 355 (own copy)             14 passed, 0 failed
migrations 494, 495, 496 off and on  different: []   off twice  different: []
web unit tests   prize-card 7, plug-track 8            passed
admin unit tests prize-draw-desk 4, prize-admin 4, plug-admin 6   passed
```

Type checks pass for both apps and for the edge function `process-jobs`. Lint of the changed files, the wording check and the mock guard
pass. No screen was opened in a browser, no email was sent, and the fetch from drand was tested with stand-in answers and one real, old round.

## 3. Manual pilot (not done yet)

Use a test project, never production. Record a sign-off there that says "TEST".

- [ ] Apply the migrations, deploy `process-jobs`, and check that both switches are off and no user screen shows Plug or a draw.
- [ ] Make a draw: 1 friend for each ticket, 1 month. Send a picture and wait for the scan. Write terms, make the seed, go live.
- [ ] Write down the seed hash from `/prize-draw/?id=...`.
- [ ] Five test accounts bring one friend each. Each friend finishes one paid test job, and staff move the dates on in the test database.
- [ ] Each of the five ticks "18 or older" and sees one ticket number and "1 ticket of 5" at the end.
- [ ] **One refund:** refund one friend's job in full. That ticket goes, and the total is 4.
- [ ] At the freeze, the page shows the tickets hash and the drand round. The hash matches the list.
- [ ] One super admin asks for the draw. They have no confirm button. A second super admin confirms.
- [ ] After the round is out, the page shows the seed, the number and the ticket. Work it out again by hand with the steps on the page.
- [ ] The person whose ticket was drawn gets a notice in the app and an email.
- [ ] **One forfeit:** pass the prize on with a reason. The next ticket in the list gets it, and the page shows both.
- [ ] **One fulfilment:** that person confirms. Open the details with a reason. Mark Ready, Out for delivery, then Handed over with a photo.
- [ ] Check the audit log: each step is there, with no name, number or address.
- [ ] Turn the switch off. The card and the results page show nothing.
