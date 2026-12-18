# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## About the project

AskAlert is an agentic marketplace where an AI agent (Claude) finds vendors or buyers, negotiates, and recommends the best options. Launch market: Lekki/Victoria Island, Lagos, Nigeria. The agent operates over WhatsApp for both buyers and vendors; the web app is a secondary PWA.

## Commands

```bash
pnpm install          # Install all workspace dependencies
pnpm dev              # Start all apps (web: :3000, admin: :3001)
pnpm build            # Build all packages and apps
pnpm lint             # Lint all packages
pnpm typecheck        # Type-check all packages
pnpm test             # Run all Vitest suites
```

Run a single package's tests:
```bash
pnpm --filter @askalert/web test
pnpm --filter @askalert/db test
# etc.
```

E2E tests (web app only):
```bash
pnpm --filter @askalert/web test:e2e
```

Database checks (required before any deploy or after any migration/Edge Function change):
```bash
pnpm verify:setup     # first time only
pnpm verify:db        # run against a local embedded Postgres
```

Push migrations to the remote Supabase project:
```bash
pnpm db:push
pnpm db:seed
```

Mock-guard (CI-enforced, runs automatically as `prebuild`):
```bash
pnpm mock-guard             # check for banned mock imports in production routes
pnpm mock-guard:prove       # assert detection works
```

Edge webhook Worker (Cloudflare):
```bash
pnpm --filter @askalert/edge-webhooks dev     # local wrangler dev
pnpm --filter @askalert/edge-webhooks deploy  # deploy to Cloudflare
```

STT proxy (Cloudflare Worker):
```bash
pnpm exec wrangler deploy  # from apps/stt-proxy
```

## Architecture

**Monorepo layout: pnpm workspaces + Turborepo**

```
apps/
  web/           Next.js 15 App Router PWA — buyer-facing (port 3000, static export)
  admin/         Next.js 15 App Router — ops/admin shell (port 3001, static export)
  edge-webhooks/ Cloudflare Worker — Flutterwave webhook verifier
  stt-proxy/     Cloudflare Worker — speech-to-text proxy (Workers AI / OpenAI / Deepgram)
  scanner/       Docker service — ClamAV virus scanner for vendor document uploads

packages/
  agent/         Claude-powered agent: roles, guardrails, autopilot, run-turn, tools
  negotiation/   Negotiation engine: state machine, policy, shortlisting, autopilot
  db/            Supabase type-safe client, RLS helpers, Zod schemas, all DB modules
  catalog/       Service catalog and seeding
  category-engine/ Category resolution logic
  channels/      Messaging channel abstractions (WhatsApp, etc.)
  conversation/  Conversation hub state
  core/          Shared domain types, mission lifecycle, autonomy levels
  payments/      Flutterwave + escrow adapter (registry pattern)
  geo/           Area normalization, Lagos geography
  whatsapp-inbound/ WhatsApp inbound message parsing
  emails/        Transactional email (Resend; React Email templates)
  ui/            Shared design tokens and components
  config/        ESLint, tsconfig bases, Prettier, Vitest base config

supabase/
  functions/     Deno edge functions: agent-turn, process-jobs, send-push,
                 ingest-webhook, send-auth-email, vendor-identity-check,
                 send-vendor-status-email
  migrations/    Versioned SQL migrations
  
tools/
  verify/        Standalone test harness — runs real SQL checks against embedded Postgres;
                 scenarios in tools/verify/scenarios/*.mjs
  loop-gate/     Last-evidence tracking for the main agentic loop
```

**Key data flows:**

1. Buyer → WhatsApp → `ingest-webhook` edge function → `missions` table job queued
2. `process-jobs` edge function → dequeues → calls `agent-turn` → Claude tools execute
3. Agent tools: search vendors, send WhatsApp messages, parse quotes, score/rank, book, escrow
4. `send-push` → web push notifications (VAPID) to PWA buyers

**Agent autonomy levels** (enforced in `packages/agent` and backend, not just prompts):
- L1 Scout: search and quote only
- L2 Negotiator (default): counter-offer within budget ceiling
- L3 Closer: book within pre-approved limits (future)

**Mission lifecycle states:**
`DRAFT → CLARIFYING → SEARCHING → OUTREACH → NEGOTIATING → RANKING → AWAITING_USER → BOOKED → PAID/ESCROWED → COMPLETED → REVIEWED` (plus `EXPIRED`, `CANCELLED`, `DISPUTED`)

## Money rules

- **Always use integers in minor units (kobo). Never floats.**
- Every amount carries a currency code.
- Format Naira with `Intl.NumberFormat('en-NG')`.
- Escrow and Flutterwave are off by default (`ESCROW_ENABLED=false`). Do not enable in code without written confirmation from the owner.

## Design system rules

- Use design tokens only. No hard-coded hex values in components.
- Navy text on orange buttons; never white small text on orange.
- Minimum touch target 44 px. Mobile-first. Light and dark mode required.

## Quality rules

- TypeScript strict. No `any`. No unused exports.
- Before finishing any task, run the checks described under "Testing discipline" below.
- Validate all external input with Zod.
- Ask before adding a new dependency.

## Testing discipline

- Run only the `tools/verify` scenarios and unit tests that cover the files you changed, plus `typecheck` for the packages you touched.
- Never start a full `pnpm verify:db`, a full `turbo` test run, or a repo-wide lint unless the owner asks. The owner runs one full check before each deploy.
- A command that runs longer than 5 minutes is stopped and reported, not waited on.
- The shared tree can hold other sessions' uncommitted files, which can contaminate a run. A full run belongs in a clean worktree.
- Commit locally. No pushes, deploys, applied migrations or live calls.

## Pre-deploy checklist

1. Run `pnpm verify:db` — must pass. Report the scenario pass count.
2. Run `pnpm mock-guard` — must report no offenders.
3. Run `pnpm build` — must succeed.
4. Regenerate any bundle files (`identity-bundle.js`, `vendor-scan-bundle.js`, etc.) before running `verify:db` if edge-function sources changed.
5. Never point `tools/verify` at the real production Supabase project. Use the embedded Postgres harness only.

## Deployment targets

Both web and admin are **static exports** (`output: 'export'`) deployed to Cloudflare Pages. There is no Node runtime at runtime. Edge functions run on Supabase (Deno). Workers run on Cloudflare.



## Phase 9 & 10 Guardrails (Strict)

- **Static Export Routing:** NEVER use dynamic routes (`[id]`) with `dynamicParams = false` for live records. Always use query-string detail pages (e.g., `/vendors/detail/?id=<uuid>`, `/requests/detail/?id=<uuid>`) with trailing slashes.
- **No PII in Storage or Logs:** NEVER store personal data, NIN/BVN, or bank account numbers in `localStorage` or `sessionStorage`. NEVER log names, phone numbers, email addresses, NIN/BVN, account numbers, file names, or raw message text. Log IDs and error codes only; hash phone numbers with `PHONE_HASH_SECRET`.
- **Copy-Lint Rules:** User-facing text, metadata, and templates must NEVER contain `escrow`, `hold`, `held`, `protected funds`, `release funds`, `safekeeping`, or `Paystack` unless approved and enabled by live flags. Approved copy: *"Pay in stages"*, *"Paid on AskAlert"*, *"Verified vendors"*.
- **WhatsApp Rollout & Send Gate:** Obey `WHATSAPP_LIVE_ENABLED` and `WHATSAPP_REPLY_MODE` (`off | shadow | allowlist | live`). Keep in `allowlist` mode until Prompt 90 passes. Every outbound send must pass the send gate (opt-out, entitlement, plan budget, quiet hours, 24h window, template registry, `maskContactDetails`) and record a `usage_event`.
- **Roles & Database:** Use role helpers in `@askalert/db` (`admin_super`, `admin_operations`, `admin_support`, `admin_readonly`). All SQL migrations must include rollback files in `supabase/rollbacks`.
