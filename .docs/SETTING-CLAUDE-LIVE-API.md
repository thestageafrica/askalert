# Setting the Claude (Anthropic) API key

Claude powers Assist, Autopilot, free-text WhatsApp capture enrichment, and related agent turns. The key is **server-only**.

## Where it lives

| Place | Put the key? |
| --- | --- |
| Supabase Edge secrets (`ANTHROPIC_API_KEY`) | **Yes** |
| Cloudflare Pages / Preview env | **No** |
| Browser / `NEXT_PUBLIC_*` | **No** |
| Git / committed `.env` | **No** |

Consumers: `supabase/functions/agent-turn`, `supabase/functions/process-jobs` (optional free-text).

## Create the key

1. Open [https://console.anthropic.com](https://console.anthropic.com) and sign in.
2. **API Keys** → **Create Key**.
3. Copy `sk-ant-…` once and store it safely.

## Set the secret (PowerShell, repo root)

```powershell
pnpm exec supabase secrets set ANTHROPIC_API_KEY=sk-ant-YOUR_KEY --yes
pnpm exec supabase secrets list
```

Optional model overrides (names only — never put keys in Pages):

```powershell
pnpm exec supabase secrets set AGENT_ROUTINE_MODEL=claude-haiku-4-5-20251001 AGENT_HARD_MODEL=claude-sonnet-4-5-20250929 --yes
```

Local Edge Function testing (optional): put the same name in `supabase/functions/.env` (gitignored pattern — see `supabase/functions/.env.example`). Prefer secrets for anything that hits the linked project.

## After deploy

Redeploy functions that read the secret if they were already running without it:

```powershell
pnpm exec supabase functions deploy agent-turn --yes
pnpm whatsapp:bundle-edge
pnpm whatsapp:bundle-outbound
pnpm exec supabase functions deploy process-jobs --yes
```

Secrets apply to new invocations; a redeploy is the reliable way to pick them up on a cold start.

## How it fits AskAlert

1. App / WhatsApp hub calls your Edge Function (not Anthropic).
2. Function reads `ANTHROPIC_API_KEY` from Deno env.
3. Rules run first; Claude only when needed (Assist / Autopilot / hard turns).
4. Every call goes through `consume_entitlement` (`ai_call`, `assist_suggestion`, `autopilot_session`).
5. Missing key → `503 anthropic_not_configured`; product falls back to rules / humans.

## Cost

Anthropic bills usage on their side. Keep budgets and kill switches on in admin. Prefer the routine (smaller) model for everyday turns.
