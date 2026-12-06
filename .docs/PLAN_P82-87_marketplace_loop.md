# Prompts 82–87 gap report and build plan

**Status:** Plan only — not started  
**Date:** 6 December 2026  
**Goal:** Close the matching → leads → quotes → buyer notify → vendor Q&A → Claude/Assist/Autopilot loop, starting with engine delivery and vendor desk presence.

---

## Spec answers (what the docs say)

### Buyer WhatsApp when a vendor quotes

**Yes — required.** Spec + prompts define a milestone loop:

- Spec: channel adapter fires events like “quotes ready”; WhatsApp templates include quotes-ready / match alerts (`.docs/AskAlert Product Spec & Architecture.md` ~§679, template table).
- **Prompt 87**: on `quote_received` / first quote / quotes ready → router chooses in-app + push + WhatsApp (free-form if 24h window open, else approved template); quiet hours and nudge caps apply.
- **Prompt 79**: template `askalert_quotes_ready` (and related) mapped in `.docs/TEMPLATE_EVENT_MAP.md` — currently flagged as **not wired**.

**Built today:** `vendor_send_quote` → `request_events.quote_received` → P87 fan-out writes **in-app `notifications`** and queues push/WA rows in `buyer_update_deliveries`. **Nothing drains** those queues to Graph/push. Buyer bell UI still uses in-memory seed (`apps/web/src/lib/app/notifications-store.tsx`), so even the DB in-app row is easy to miss.

### Vendor “Ask a question” → which buyer channel?

**Yes — relay through AskAlert, not direct phone.** Spec + prompts:

- Spec §646 / §490: vendor lead card buttons include Ask; Relay/Assist/Autopilot conversations run through AskAlert so the agent can read/help; phone share only after consent.
- **Prompt 59 / 83**: Ask relays the question to the buyer (masked), answer returns to vendor, within **relay budgets**.
- **Prompt 84**: one `buyer_vendor` conversation per request+vendor; messages mask contacts; outbound uses preference / 24h window / entitlement ladder (app ↔ WhatsApp).

**Built today:** hub SQL `conversation_ensure_buyer_vendor` + masking **exist**. Vendor inbox “Ask” is a **local stub** (status toast only). WhatsApp `lead:ask` is **not handled** in inbound. No credit metering on real relay sends.

### Claude / Assist / Autopilot — which prompts, what’s built?

| Prompt | Intent | Built | Not built |
|--------|--------|-------|-----------|
| **29** (Phase 1) | Agent core, Assist drafts / Autopilot negotiate | `packages/agent` library | Live in-app Assist approval UI |
| **84** | Conversation hub | SQL + buyer concierge UI (partial) | Full buyer↔vendor relay UX |
| **85** | Claude roles (intake, concierge, liaison, negotiator…) | Rules `agent_hub_concierge_turn`; `agent-turn` Edge exists; Claude used for **WA capture free-text / STT cleanup** | Claude **not** driving Assist/Autopilot deal loop; web chat does not call `agent-turn` |
| **86** | Negotiation state machine + policy | SQL + `packages/negotiation` rules | Claude negotiator; Assist approve-each / Autopilot send |
| **87** | Buyer feedback milestones | Fan-out SQL | WA/push drain; live notifications UI |

**Where Claude actually runs today:** WhatsApp capture enrichment + optional transcript normalize + unused `agent-turn` function. **Not** yet the labelled “AskAlert assistant” negotiating in Assist/Autopilot.

---

## Root cause: quoted lead vanishes on refresh

Not SQL filtering `quoted` out — `vendor_list_leads` (migration `20260375000001_vendor_quotes_p83.sql`) keeps quoted.

Primary cause: `apps/web/src/lib/vendor/vendor-store.tsx` seeds from `apps/web/src/lib/vendor/mock-leads.ts` / localStorage; after quote, refresh replaces with remote list (or empty) → seed IDs disappear. There is also **no vendor “Quotes / Deals” surface** that lists open quotes after leaving the lead card.

---

## Architecture (target loop)

```mermaid
flowchart LR
  subgraph outreach [Prompt82]
    Req[request_create]
    match[request_run_matching]
    wave[outreach_wave]
    lead[vendor_leads]
  end
  subgraph quote [Prompt83]
    vApp[Vendor app or WA]
    send[vendor_send_quote]
    quotes[quotes table]
  end
  subgraph notify [Prompt87]
    fanout[buyer_fanout_milestone]
    inApp[notifications]
    waDrain[WA outbox drain]
  end
  subgraph relay [Prompt84]
    bv[buyer_vendor conversation]
    mask[maskContactDetails]
  end
  subgraph agent [Prompt85_86]
    assist[Assist drafts]
    auto[Autopilot policy]
  end
  Req --> match --> wave --> lead
  lead --> vApp --> send --> quotes
  send --> fanout --> inApp
  fanout --> waDrain
  lead -->|Ask question| bv --> mask
  quotes --> assist
  assist --> auto
```

---

## Sequenced build plan

### Phase A — Engine delivery (Prompt 82 leftovers)

1. **WhatsApp lead deliver:** from `request_deliver_match_lead`, enqueue real `whatsapp_outbox` (interactive or template via existing `packages/channels/src/whatsapp/vendor-lead-delivery.ts`); stop at log-only `queued_for_outbox`.
2. **Restore instant quote** on deliver when rate card fits + opt-in (regressed in hub-parity).
3. Align **verify 61** with hub-parity `leads_live` (in-app leads always; WA gated) + scenario for outbox enqueue.
4. Admin: read/write toggle for `requests.leads_live` (Settings) + show `quotes` not only `offers`.

### Phase B — Vendor desk presence (quote-disappear bug + Prompt 83 UI P0)

1. **Kill mock seed when Supabase live** — remote-only leads/quotes/bookings; no `mock-leads` overwrite.
2. **Vendor Quotes/Deals tab** (or leads filters: Open / Quoted / Declined / Expired) backed by `vendor_list_leads` + quotes on lead detail; persist after refresh.
3. Lead detail: photos/transcript/area/budget; actions Rate card / Custom / Inspection / Decline / Withdraw / Revise.
4. Wire `vendor_dashboard_stats` on dashboard (drop local counters).

### Phase C — Buyer quote notify (Prompt 87 drain)

1. Worker/cron or `process-jobs` drain of `buyer_update_deliveries` for `first_quote` / `quotes_ready` → WhatsApp (template `askalert_quotes_ready` when outside window) + `send-push`.
2. Buyer notifications store reads real `notifications` RPC.
3. Buyer request compare: real fields from `quotes` (amount, kind, breakdown); remove hardcoded 4.8 / always-recommended.

### Phase D — Vendor Ask → buyer_vendor relay (Prompt 84 + 83 Ask)

1. “Ask a question” → `conversation_ensure_buyer_vendor` + send masked message; open `/vendor/chat` (or buyer Messages) on same conversation.
2. WhatsApp inbound `lead:ask` → same conversation; outbound ladder to buyer WA/app.
3. Meter `relay_message` / `send_whatsapp` against **server** plan entitlements (not browser `plan-store` mock).

### Phase E — Claude in the loop (Prompts 29 / 85 / 86) — after D

1. Wire hub inbound to call agent when request mode is Assist/Autopilot (beyond rules concierge).
2. Assist: drafts as suggestions until buyer approves (UI).
3. Autopilot: negotiator drafts → policy engine (`packages/negotiation`) → send as AskAlert assistant; never exceed ceiling.
4. Keep Claude budgets in usage_events; kill switch already in admin.

---

## UI upgrade notes (tied to phases)

- **Vendor leads:** master/detail desk, not a single amount form (Phase B).
- **Buyer request:** honest compare + “What’s happening” from milestones (Phase C).
- **Admin request:** outreach event rail + live flag (Phase A).
- **Chat:** full-screen composer already; add vendor entry to same hub conversation (Phase D).

## Out of scope for first merge train

Full Plug referral (91–95), escrow live, native apps. Autopilot beta only after Assist approval UX works.

## Verification gates

Each phase: `pnpm verify:db` (extend scenarios 61/62/63/67), web typecheck/tests; before deploy show verify pass count; WA stays allowlist until Phase C/D send paths proven.

## Related files

| Area | Paths |
|------|--------|
| Matching / outreach | `supabase/migrations/20260374000001_matching_outreach_p82.sql`, `packages/core/src/matching.ts`, `request-matching.ts` |
| Quotes | `supabase/migrations/20260375000001_vendor_quotes_p83.sql`, `apps/web/src/components/vendor/leads-inbox.tsx`, `vendor-store.tsx` |
| Hub | `supabase/migrations/20260376000001_conversation_hub_p84.sql` |
| Agent | `packages/agent`, `supabase/functions/agent-turn`, `20260378000001_agent_orchestrator_p85.sql` |
| Negotiation | `packages/negotiation`, `20260379000001_negotiation_deal_p86.sql` |
| Buyer fan-out | `20260380000001_buyer_feedback_p87.sql`, `.docs/TEMPLATE_EVENT_MAP.md` |
| Verify | `tools/verify/scenarios/61-*.mjs`, `62-*.mjs`, `63-*.mjs`, `67-*.mjs` |

## Checklist

- [ ] Phase A — Engine delivery
- [x] Phase B — Vendor desk presence (Prompt 98)
- [x] Phase C — Buyer quote notify (Prompt 100)
- [x] Phase D — Vendor Ask relay (Prompt 101)
- [x] Phase E — Claude Assist (Prompt 102); Autopilot remains Prompt 103
