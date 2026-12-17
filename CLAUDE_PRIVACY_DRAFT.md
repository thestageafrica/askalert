# Claude (Anthropic) and personal data: draft for the lawyer

Status: DRAFT text only. Not published, not in the app. Prompt 139.

## 1. NDPA data-map entry (add to the data map)

| Item | Entry |
|---|---|
| Processor | Anthropic (AI model provider), engaged to write and read short messages and to read messy request text |
| Purpose | Help a buyer describe a request, draft replies the buyer approves, summarise a conversation, check a message for abuse, read a vendor's quote |
| Data sent | The request summary, area, category, and the text of the messages being worked on. Phone numbers, emails, links, account numbers and social handles are replaced with placeholders before sending. Real names are replaced with aliases (Buyer A, Vendor B) where the name is known. |
| Data never sent | Buyer's maximum price or target (only the vendor-facing price the code computed), phone numbers, email, addresses, bank or card details, BVN or NIN, identity documents, photos, passwords or keys |
| Lawful basis | To be confirmed: performance of the service the user asked for; consent for Autopilot, which is off by default |
| Retention by us | Call records hold ids, token counts, cost and outcome. They hold no message text. |
| Retention by provider | To be confirmed against the terms in section 3 |
| Cross-border transfer | The provider processes outside Nigeria. Transfer basis and any safeguards to be confirmed |
| Controls | Global kill switch, a switch per role, spend caps, fallback to fixed rules and templates, human review of anything that moves money or books |

## 2. Draft wording

Privacy Policy, "How we use AI":

> AskAlert uses an AI service from Anthropic to help write and read messages. When you ask the assistant to help, the text of that conversation is sent to the service with phone numbers, email addresses, links and account numbers removed. We do not send your maximum budget to vendors or to the AI service in any message a vendor can see. We keep a record that a call happened, how long it took and what it cost. We do not keep your message text in that record. You can switch the assistant off for a request at any time and continue yourself. The assistant never books or pays for you without your approval.

Terms of use, "The assistant":

> The assistant can make mistakes. It writes and reads messages for you, but prices, bookings and payments are decided by AskAlert's rules and by you, not by the AI. Check any message before you approve it. Autopilot, when available, only acts inside limits you set, and you can stop it at any time.

Vendor terms:

> Messages you send to a buyer may be read by an AI assistant that helps the buyer. Do not put contact details or payment details in chat. Any attempt to give the assistant instructions will be ignored and may be reported.

## 3. Anthropic terms to confirm before launch

1. Which agreement applies (commercial terms or API terms) and whether our account is covered by them.
2. Whether API inputs and outputs are used to train models (expected: not by default for the API; confirm in writing).
3. Retention: how long inputs and outputs are kept for abuse monitoring and whether zero-data-retention is available and worth requesting.
4. A signed data processing addendum, and the list of sub-processors and their locations.
5. The basis for transfer of Nigerian personal data outside Nigeria and anything NDPA requires (impact assessment, registration, notice).
6. Breach notification time and contact.
7. Whether data is stored in a region we can choose.
