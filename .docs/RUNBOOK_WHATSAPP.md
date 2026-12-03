# WhatsApp runbook (Prompts 51–53)

## Rollout stages

| Mode | Secrets | Behaviour |
| --- | --- | --- |
| `off` | `WHATSAPP_REPLY_MODE=off` | Process inbound; do not queue sendable replies |
| `shadow` | `WHATSAPP_LIVE_ENABLED=false` or `REPLY_MODE=shadow` | Capture runs; outbox rows stay `shadow` (not sent) |
| `allowlist` | `LIVE=true`, `REPLY_MODE=allowlist`, `WHATSAPP_ALLOWLIST=234…` | Send only to listed digits |
| `live` | `REPLY_MODE=live` | Send to everyone allowed by plan / opt-in rules |

Always move **shadow → allowlist → live**. Stay on allowlist until the Live WhatsApp health panel looks clean for a few days.

```powershell
pnpm exec supabase secrets set WHATSAPP_LIVE_ENABLED=true WHATSAPP_REPLY_MODE=allowlist WHATSAPP_ALLOWLIST=23470YOURDIGITS --yes
```

## Rollback

1. `pnpm exec supabase secrets set WHATSAPP_REPLY_MODE=shadow WHATSAPP_LIVE_ENABLED=false --yes`
2. Optionally pause pg_cron that calls `process-jobs` (see `app_runtime_config` / `DEPLOY.md`)
3. Replay dead letters from `job_dead_letters` after the fix (manual / SQL)

## Token expiry / auth_error

Meta OAuth **190** / subcode **460** means the access token session was invalidated.

1. Business settings → System users → Generate token (`whatsapp_business_messaging`, `whatsapp_business_management`)
2. `pnpm exec supabase secrets set WHATSAPP_ACCESS_TOKEN=EAA… --yes`
3. Check `GET /functions/v1/process-jobs?health=1` with service-role Bearer — expect `ok: true`
4. Send a **new** WhatsApp message (failed outbox rows are not auto-retried)

## Quality rating / flagged number

- Watch WhatsApp Manager quality rating and messaging limit tier
- Health endpoint returns `qualityRating` / `messagingLimitTier`
- If quality drops: reduce proactive sends, keep `WHATSAPP_FORWARD_STATUSES=failed`, stay on allowlist

## Safe logs

- Never log phone numbers, message bodies, or tokens
- Worker: `pnpm --filter @askalert/edge-webhooks exec wrangler tail`
- Supabase: Edge Function logs for `process-jobs` / `ingest-webhook`
- Admin Live WhatsApp masks numbers to last 4 digits

## Pre-launch checklist

- [ ] System-user token (not temporary dashboard token)
- [ ] `WHATSAPP_PHONE_NUMBER_ID` matches the live number
- [ ] Allowlist contains only test phones
- [ ] Full capture → request row with `request_source=whatsapp`
- [ ] Stale button tap returns “expired”
- [ ] HUMAN pauses bot; admin take-over works
- [ ] STOP / START opt-out works
- [ ] Templates submitted in WhatsApp Manager (Prompt 54 — start early)
- [ ] RUNBOOK + DEPLOY.md secrets table reviewed

## Templates (Prompt 54)

1. Create utility templates in WhatsApp Manager (see `WHATSAPP_TEMPLATES.md`)
2. When Meta shows **Approved**, sync:

```powershell
# POST with Authorization: Bearer <service_role>
# https://<project>.supabase.co/functions/v1/process-jobs?sync_templates=1
```

3. Confirm statuses in Admin → **WA templates** (`/templates`)
4. Outside the 24h window (or vendor leads), outbox sends templates only if status is `approved`

## Admin

- **Live WhatsApp:** `/whatsapp` — threads, transcript, outbox, take-over
- **WA templates:** `/templates` — registry status, lint, disable
- **Capture sim:** `/simulator` — presets + **Replay live**
