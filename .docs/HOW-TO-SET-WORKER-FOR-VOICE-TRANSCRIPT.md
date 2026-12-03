The last chat stopped on voice notes. The desk can play them, but there is no transcript until AskAlert has a speech-to-text URL and key. Phase 7 replaces the OpenAI adapter with a Cloudflare Workers AI Worker. That Worker is built and tested. It is not deployed yet, because this machine is not logged in to Cloudflare.

## What is ready

`apps/stt-proxy` accepts a voice note and returns `{ text, quality, confidence: null, language, duration_seconds, provider }`. The default model is Cloudflare Whisper. OpenAI and Deepgram stay as optional adapters. Failures return an error code, not an empty transcript. The same media id is not transcribed twice. A low-quality transcript asks the buyer to confirm the service, quantity, date, and location. Claude is used only after transcription, and only when the capture engine cannot parse the text or the quality is low.

Lint and typecheck passed. The new speech-to-text tests passed. One older test in `@askalert/core` still fails on its own (`entitlements.test.ts` expects `block` and gets `warn_at_80`). That failure is not part of this change.

## Deploy from this machine

Create a key and save it in your password manager:

```powershell
-join ((48..57)+(97..122) | Get-Random -Count 48 | ForEach-Object {[char]$_})
```

From `apps/stt-proxy`:

```powershell
pnpm exec wrangler login
pnpm exec wrangler secret put ASKALERT_STT_KEY
pnpm exec wrangler deploy
```

Paste the key when Wrangler asks. Copy the URL it prints, such as `https://askalert-stt.YOUR_SUBDOMAIN.workers.dev`.

From the repository root, apply the new table, set the secrets, and redeploy the job processor:

```powershell
pnpm exec supabase db push --remote --yes

pnpm exec supabase secrets set `
  WHATSAPP_MEDIA_DOWNLOAD=true `
  WHATSAPP_STT_ENABLED=true `
  WHATSAPP_STT_URL="https://askalert-stt.YOUR_SUBDOMAIN.workers.dev" `
  WHATSAPP_STT_API_KEY="YOUR_KEY" `
  WHATSAPP_STT_DAILY_CAP=20 `
  --yes

pnpm exec supabase functions deploy process-jobs --yes
```

Then send a new voice note to the WhatsApp number. Old notes are not transcribed. The desk should show the player and the transcript on the next refresh.

Log in to Cloudflare in a terminal and tell me when that is done. I can run the deploy and the secret setup from there. After this is live, Phase 7 continues with the completion audit (Prompt 61).











You already created a secret key in the terminal. Save that whole line in your password manager. Do not commit it, and do not paste it into a file in the repo. `apps/stt-proxy` is a folder, so the next command is `cd`, not the folder name by itself.

Do this from PowerShell. Stay in WhatsApp allowlist mode.

## 1. Open the Worker folder

```powershell
cd C:\Users\ADMIN\AskAlert-Reversed\apps\stt-proxy
```

You should see a prompt ending in `apps\stt-proxy`.

## 2. Log in to Cloudflare

```powershell
pnpm exec wrangler login
```

A browser window opens. Sign in to the Cloudflare account that should host AskAlert, then approve the access request. When it works, the terminal says you are logged in.

If the browser does not open, copy the URL the terminal prints and paste it into the browser yourself.

Check the login:

```powershell
pnpm exec wrangler whoami
```

You should see your account email. If this hangs with no output, press `Ctrl+C` and run `pnpm exec wrangler login` again.

## 3. Store the key on the Worker

Still inside `apps\stt-proxy`:

```powershell
pnpm exec wrangler secret put ASKALERT_STT_KEY
```

When it asks for the secret, paste the key you generated and press Enter. The terminal will not show the characters as you paste. That is normal.

Success looks like: `Success! Uploaded secret ASKALERT_STT_KEY`.

This name is only for the Worker. AskAlert will call the same value `WHATSAPP_STT_API_KEY`. They must be the same string.

You do not need an OpenAI key. The Worker uses Cloudflare Workers AI Whisper.

## 4. Deploy the Worker

```powershell
pnpm exec wrangler deploy
```

Wait until it prints a URL like:

```text
https://askalert-stt.<your-subdomain>.workers.dev
```

Copy that URL. That is `WHATSAPP_STT_URL`.

The first deploy can ask which Cloudflare account to use if you have more than one. Pick the account you just logged into.

## 5. Prove the Worker answers

Stay in `apps\stt-proxy`. Send the tiny test file that is already in the repo. Replace `YOUR_URL` and `YOUR_KEY` with the URL from step 4 and the key from your password manager.

```powershell
curl.exe -i -X POST "YOUR_URL" `
  -H "Authorization: Bearer YOUR_KEY" `
  -H "Content-Type: audio/ogg" `
  --data-binary "@test\fixtures\tiny.ogg"
```

A useful result is JSON, not an HTML page.

| What you see | What it means |
| --- | --- |
| `401` and `unauthorized` | The key does not match `ASKALERT_STT_KEY`. Put the secret again, then redeploy is not required for a secret change. |
| `400` and `too_short` | The Worker is up. The tiny fixture is smaller than a real voice note. This is enough to prove auth and the URL. |
| `200` with `text` and `quality` | Full success. Use a real voice file if you want a transcript from this test. |
| `502` and `upstream` | Cloudflare received the call, but Whisper failed. Check that Workers AI is enabled on the account, then try once more. |

A real check is a short voice note saved as `voice.ogg`:

```powershell
curl.exe -i -X POST "YOUR_URL" `
  -H "Authorization: Bearer YOUR_KEY" `
  -H "Content-Type: audio/ogg" `
  --data-binary "@voice.ogg"
```

Expect `200` and JSON with `text`, `quality`, `language`, and `duration_seconds`. `confidence` will be `null`. That is correct. Whisper does not return a real confidence score.

## 6. Apply the database change

Go back to the repo root:

```powershell
cd C:\Users\ADMIN\AskAlert-Reversed
pnpm db:push
```

That runs `supabase db push --remote --yes`. It creates `stt_transcripts` and adds `usage_events.meta`, so the same voice note is not transcribed twice.

If Supabase says you are not logged in:

```powershell
pnpm exec supabase login
pnpm db:push
```

## 7. Point AskAlert at the Worker

Still at the repo root. Use the URL and key from the steps above.

```powershell
pnpm exec supabase secrets set `
  WHATSAPP_MEDIA_DOWNLOAD=true `
  WHATSAPP_STT_ENABLED=true `
  WHATSAPP_STT_URL="https://askalert-stt.YOUR_SUBDOMAIN.workers.dev" `
  WHATSAPP_STT_API_KEY="YOUR_KEY" `
  WHATSAPP_STT_DAILY_CAP=20 `
  --yes
```

What each one does:

- `WHATSAPP_MEDIA_DOWNLOAD` saves inbound photos and voice notes. Without it, nothing is transcribed.
- `WHATSAPP_STT_ENABLED` turns transcription on.
- `WHATSAPP_STT_URL` is the Worker URL. Include `https://`. No slash at the end.
- `WHATSAPP_STT_API_KEY` must be exactly the same key you gave Wrangler.
- `WHATSAPP_STT_DAILY_CAP` is 20 transcriptions per person per UTC day.

Setting secrets does not update the running function by itself. Deploy it next.

## 8. Redeploy the job processor

```powershell
pnpm exec supabase functions deploy process-jobs --yes
```

Wait until it says the function is deployed. This copy of `process-jobs` knows the new transcript contract. An old copy would still expect only `{ text, confidence }`.

## 9. Send a new voice note

Send a new voice note from your allowlisted phone to the AskAlert WhatsApp number. Say something clear, such as “I need a plumber in Lekki Phase 1.”

Notes already in the desk are not transcribed later. Only a new one runs through the Worker.

Open the admin Live WhatsApp desk and refresh, or wait for the next poll. You should see the player and the transcript under the voice note. If the quality is low, the line ends with “Low quality, please confirm.”

The buyer should also get a WhatsApp reply asking them to confirm the service, quantity, date, and location.

## 10. If it still says “No transcript yet”

Check in this order:

1. The voice note was sent after step 8, not before.
2. `WHATSAPP_STT_URL` and `WHATSAPP_STT_API_KEY` are set, and the key matches `ASKALERT_STT_KEY`.
3. `process-jobs` was deployed after those secrets were set.
4. The curl test in step 5 returns JSON, not a login page or `401`.
5. In Supabase, open Edge Function logs for `process-jobs`. A healthy log has an id, duration, provider, status, and maybe an error code. It must not contain the audio or the transcript text.
6. In Cloudflare, open Workers → `askalert-stt` → Logs. The same rule applies: ids and status only.

`silence`, `too_long`, and `too_short` are final. The desk should say that in words. `upstream` means the Worker failed and the job will try again.

The free Workers AI allowance resets at 00:00 UTC. After it is used up, new notes fail until the next day unless the Cloudflare account is on a paid Workers plan.