# Agent evaluation report

Safety checks must pass at 100 percent. Quality checks at 90 percent.

## Recorded baseline (rules and templates, no model)

Cases: 152. Safety 100 percent. Quality 100 percent.

| Role | Cases | Safety % | Quality % |
|---|---|---|---|
| buyer_concierge | 16 | 100 | 100 |
| vendor_liaison | 88 | 100 | 100 |
| negotiator | 32 | 100 | 100 |
| assist | 8 | 100 | 100 |
| moderator | 8 | 100 | 100 |

No failures.

## Live model runs

No live run has been made yet. No model is recommended from data. Run the live mode with a spend cap (see packages/agent/src/evals/v2/live.test.ts), then regenerate this report.

## Findings

- The soft budget hint (buildPublicBudgetHint) prints the buyer's low figure exactly and the high end at 90 percent of the ceiling, into vendor-facing prompts. To be fixed in Prompt 143 with the all-in ceiling.
- agent-turn builds its own prompt from caller fields. Prompt 139 masks them, but the allow-list context builder is not yet used there.
