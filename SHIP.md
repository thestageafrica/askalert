# AskAlert: commit → push → deploy (Windows / PowerShell)

Work from the repo root:

```powershell
cd C:\Users\ADMIN\AskAlert-Reversed
```

Local notes live under `.docs/` and `.prompts/` and are **gitignored**. This file (`SHIP.md`) is the tracked ship guide.

---

## What deploys where

| Change type | How it goes live |
|---|---|
| `apps/web`, `apps/admin`, most packages | **Git push to `main`** → Cloudflare Pages builds |
| `supabase/migrations/*` | **`pnpm db:push`** (not git alone) |
| `supabase/functions/*` | **`npx supabase functions deploy …`** (not git alone) |
| WhatsApp / vendor / outbound **bundles** | Regenerate with scripts, then deploy the function that embeds them |

Pushing git does **not** apply DB or Edge Functions. You often need **all three**: quality checks → `db:push` / function deploy → commit + push.

---

## Static checklist (before commit / push / deploy)

### Always (any code change)

```powershell
pnpm lint
pnpm typecheck
pnpm test
```

### If you touched migrations, Edge Functions, or identity SQL/JS

1. Add/update a scenario under `tools/verify/scenarios/`.
2. Rebuild bundles if sources changed:

```powershell
pnpm whatsapp:bundle-edge
pnpm whatsapp:bundle-outbound
# node scripts/bundle-vendor-identity.mjs
```

3. Run verification (throwaway Postgres; never prod):

```powershell
pnpm verify:db
```

Optional — one scenario:

```powershell
$env:VERIFY_ONLY='84-wa-linked-plan-metering'
pnpm verify:db
Remove-Item Env:VERIFY_ONLY
```

4. Run **`pnpm verify:db` again** immediately before `db:push` or any functions deploy.

### Ignored by default (do not fight this)

These stay on disk but will not show in `git status` / will not commit:

- `.docs/`
- `.prompts/`
- `CLAUDE.md`, `UI_POLISH_PLAN.md`, `AGENTS.md`
- `*.log` and deploy/verify log dumps
- loop-gate `last-evidence*.json`

### Safe staging (usual day-to-day)

```powershell
git status
git add apps packages supabase tools/verify SHIP.md
git status
git commit -m "fix(scope): why this change."
git push origin HEAD
```

Avoid bare `git add .` unless you have reviewed `git status` and only product paths remain.

---

## Deploy order (production)

### A) Migrations

```powershell
pnpm verify:db
pnpm db:push
```

### B) Edge Functions

```powershell
pnpm verify:db
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh --yes
# also: ingest-webhook, send-push, agent-turn, …
```

### C) Secrets (only when needed)

```powershell
npx supabase secrets set KEY=value --project-ref krrvatcjgytdbsiyvqyh --yes
```

### D) Web / admin

Commit + push `main` → Cloudflare Pages.

---

## Local `pnpm build` vs Cloudflare

Local build often fails if `.env.local` has `NEXT_PUBLIC_SITE_URL=http://localhost:3000`. That is expected. For UI-only work, lint + typecheck + CF build after push are enough.

---

## Happy path (DB + process-jobs + web)

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm whatsapp:bundle-edge
pnpm verify:db
pnpm db:push
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh --yes
git add apps packages supabase tools/verify SHIP.md
git commit -m "fix(scope): why this change."
git push origin HEAD
```

UI-only: skip verify / db:push / functions deploy; still lint + typecheck, then:

```powershell
git add apps/web apps/admin packages/ui
git commit -m "polish(web): …"
git push origin HEAD
```

---

## Quick reference

| Goal | Command |
|---|---|
| Quality gate | `pnpm lint` · `pnpm typecheck` · `pnpm test` |
| DB/Edge harness | `pnpm verify:db` |
| Apply migrations | `pnpm db:push` |
| Deploy one function | `npx supabase functions deploy <name> --project-ref krrvatcjgytdbsiyvqyh --yes` |
| Rebuild WA edge bundle | `pnpm whatsapp:bundle-edge` |
| Ship frontend | `git push origin HEAD` |

See also: [DEPLOY.md](./DEPLOY.md) for Cloudflare env, WhatsApp secrets, and domains.
