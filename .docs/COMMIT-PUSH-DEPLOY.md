# AskAlert: commit → push → deploy (Windows / PowerShell)

Work from the repo root:

```powershell
cd C:\Users\ADMIN\AskAlert-Reversed
```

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

## Static checklist (do this before commit / push / deploy)

### Always (any code change)

```powershell
pnpm lint
pnpm typecheck
pnpm test
```

Fix failures before you commit.

### If you touched migrations, Edge Functions, or identity SQL/JS

1. **Add/update a verify scenario** under `tools/verify/scenarios/` when you add a migration or Edge Function.
2. **Rebuild bundles** if those sources changed:

```powershell
pnpm whatsapp:bundle-edge      # process-jobs whatsapp-bundle.js
pnpm whatsapp:bundle-outbound  # if outbound helpers changed
# vendor identity (when that package changed):
# node scripts/bundle-vendor-identity.mjs
```

3. **Run DB verification** (throwaway Postgres; never points at prod):

```powershell
pnpm verify:db
```

Optional — one scenario only:

```powershell
$env:VERIFY_ONLY='84-wa-linked-plan-metering'
pnpm verify:db
Remove-Item Env:VERIFY_ONLY
```

You want a line like: `277 passed, 0 failed.`

4. Run **`pnpm verify:db` again** immediately before `db:push` or any `functions deploy`, and keep the pass count.

### Do not commit

- `.env`, secrets, API keys
- Local logs (`*.log`, `verify-*.log`, `fn-*.log`, `db-push-*.log`)
- Random docs/prompt edits you did not mean to ship

Check with:

```powershell
git status
git diff
```

---

## Deploy order (production)

Use only the steps that match what you changed.

### A) Database migrations

```powershell
pnpm verify:db
pnpm db:push
```

(`db:push` is already `--remote --yes` in this repo.)

### B) Edge Functions

Rebuild bundles first if needed, then:

```powershell
pnpm verify:db

# Examples (pick what you changed):
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh --yes
npx supabase functions deploy ingest-webhook --project-ref krrvatcjgytdbsiyvqyh --yes
npx supabase functions deploy send-push --project-ref krrvatcjgytdbsiyvqyh --yes
npx supabase functions deploy agent-turn --project-ref krrvatcjgytdbsiyvqyh --yes
```

CLI may ask for confirmation; `--yes` is for non-interactive runs. Prefer confirming carefully when you run it yourself.

### C) Secrets (only when a secret must change)

```powershell
npx supabase secrets set KEY=value --project-ref krrvatcjgytdbsiyvqyh --yes
```

Example:

```powershell
npx supabase secrets set WHATSAPP_PILOT_CAPTURE=false --project-ref krrvatcjgytdbsiyvqyh --yes
```

### D) Web / admin (Cloudflare)

Commit + push `main`. Cloudflare Pages builds from Git. No separate “pages deploy” command in day-to-day flow.

---

## Commit + push (PowerShell)

`<files>` in the happy-path recipe is a **placeholder**. Replace it with real paths from `git status`.

```powershell
git status
git diff
git log -5 --oneline

# Option A — list each path (safest)
git add apps/web/src/components/app/home-view.tsx packages/ui/src/styles.css

# Option B — whole folders that belong to this change
git add apps/web/src/components/app apps/web/src/components/vendor apps/admin/src packages/ui/src/styles.css

# Option C — interactive pick (if your git supports it)
# git add -p

git status   # confirm only the intended files are staged (green / "Changes to be committed")

git commit -m "fix(wa): short why-focused summary." -m "Optional second paragraph with a bit more detail."

git push origin HEAD
```

Conventional style used here: `fix(wa): …`, `feat(web): …`, `fix(db): …`.

### UI-only ship example

After lint + typecheck (no DB / Edge changes):

```powershell
git add apps/web/src/components apps/admin/src packages/ui/src/styles.css .docs/COMMIT-PUSH-DEPLOY.md
git status
git commit -m "polish(web): tighten buyer and vendor UI chrome."
git push origin HEAD
```

### Safe default: let `.gitignore` drop junk, then stage by area

Log files, verify dumps, and loop-gate evidence are ignored in `.gitignore`, so they will not appear in `git status` once ignored.

For a normal UI/app ship you can stage **by area** instead of listing every file:

```powershell
# Review what changed
git status

# Stage only product code + ship docs (paths you usually mean to ship)
git add apps/web apps/admin packages/ui .docs/COMMIT-PUSH-DEPLOY.md

# Or, after a DB/Edge change:
# git add supabase/migrations supabase/rollbacks supabase/functions packages tools/verify/scenarios

git status   # confirm staging looks right
```

Still avoid `git add .` at the repo root if you have local edits under `.prompts/` or large product-spec notes you did not intend to ship. Prefer `git add apps packages supabase` (and specific `.docs` files).

---

## Local `pnpm build` vs Cloudflare

Local `pnpm build` often **fails on purpose** if `.env.local` has:

`NEXT_PUBLIC_SITE_URL=http://localhost:3000`

Production builds on Cloudflare use the real `https://…` site URL. For UI-only work, **lint + typecheck** (and CF’s build after push) are enough. You do not need a green local `pnpm build` unless you temporarily set a public HTTPS site URL.

---

## One “happy path” recipe (most common)

After finishing a feature that touches **DB + process-jobs + web**:

```powershell
# 1) Static quality
pnpm lint
pnpm typecheck
pnpm test

# 2) Bundles (if WA inbound / process-jobs sources changed)
pnpm whatsapp:bundle-edge

# 3) Real DB/Edge check
pnpm verify:db

# 4) Production DB + function
pnpm db:push
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh --yes

# 5) Ship code (CF Pages) — replace paths with your real changed files
git add apps/web/src/components packages/ui/src/styles.css
git commit -m "fix(scope): why this change."
git push origin HEAD
```

If you only changed React/UI and no Supabase: skip steps 2–4; still run lint/typecheck/test, then commit + push.

---

## Quick reference

| Goal | Command |
|---|---|
| Quality gate | `pnpm lint` · `pnpm typecheck` · `pnpm test` |
| DB/Edge harness | `pnpm verify:db` |
| Apply migrations | `pnpm db:push` |
| Deploy one function | `npx supabase functions deploy <name> --project-ref krrvatcjgytdbsiyvqyh --yes` |
| Rebuild WA edge bundle | `pnpm whatsapp:bundle-edge` |
| Ship frontend | `git commit` → `git push origin HEAD` |

---

## Rules of thumb

1. **`verify:db` before every `db:push` and every functions deploy.**
2. **Regenerate bundles before verify/deploy** if you edited their TypeScript sources.
3. **Git push ≠ Supabase deploy.**
4. Prefer **small commits**; stage only intended files.
5. Never put real keys in `tools/verify` or commit `.env`.

See also: [DEPLOY.md](../DEPLOY.md) for Cloudflare Pages env, WhatsApp secrets, and domain setup.
