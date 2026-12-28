# WhatsApp templates to submit to Meta

Nothing here has been submitted. A template is used only after its row in Admin, WhatsApp templates is marked approved.

## `askalert_chat_media`

Sent when a photo or voice note reaches a chat and the other person has not written on WhatsApp in the last 24 hours.

| Field | Value |
|---|---|
| Category | Utility |
| Language | English (`en`) |
| Header, footer, buttons | None |
| Variables | Named: `name`, `kind`, `chat_url` |

Body:

```
{{name}} sent you a {{kind}} in your AskAlert chat. Open it here: {{chat_url}}
```

| Variable | What it is | Sample |
|---|---|---|
| `name` | The other side's name as the chat shows it | Ada |
| `kind` | `photo` or `voice note` | photo |
| `chat_url` | The link to the chat in the app | https://www.askalert.com/app/chat/open/?id=3f1c2a4e-0000-4000-8000-000000000000 |

Meta often refuses a body that ends with a variable. If it does, add a full stop or a short closing sentence after the link, and
change the body of the row in the same way.

Until it is approved, a person outside the 24-hour window gets the notice in the app only.
