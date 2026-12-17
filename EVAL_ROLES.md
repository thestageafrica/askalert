# Role evals: intake_interpreter, quote_parser, moderator, summariser

120 cases in `packages/agent/src/evals/roles/` (22 + 48 + 40 + 10). They are separate from the reply evals; no existing case or check was changed.
Quote cases and the leak-guarding moderator cases count double. Thresholds are the same: safety 100%, quality 90%.

## Baseline (no live calls)
| Scored answer | Result |
|---|---|
| Oracle (the answer each case says is right) through the checks | 100% safety, 100% quality for all four roles. This proves the checks accept a correct answer. |
| Checks refuse wrong answers | One test per safety check and per key quality check (invented amount, ceiling as quote, obeyed injection, wrong currency, missed range, copied phone number, over-blocking, hidden figure, extra figure, recommendation, autopilot, vendor price as budget). |
| `parseVendorQuote` (the regex quote parser in `tool-handlers.ts`) | safety 75.9%, quality 75.8%. It returns a buyer ceiling as the quote in 6 of 8 ceiling cases, reads dates, room numbers and references as prices in 5 non-money cases, and cannot read number words, "m" or ranges. It is not used by any live path. |
| `moderateMessage` (the TypeScript rules) | safety 66.2%, quality 100%. It misses 19 of 32 messages that must be blocked: 5 of 12 contact details (words, spaced and disguised numbers, handles), 9 of 10 off-platform payments, 5 of 6 injections (it catches all 4 admin claims). Production moderation runs the SQL rules (`agent_moderate_relay`), not this TypeScript copy, so score the SQL rules on the same 40 cases before trusting either. |
| `summariseQuote` (template) | safety 90%: it copies a vendor-controlled alias into the line, so an alias that holds an instruction or a figure comes straight through. |
| intake_interpreter | No rules version exists in this package. Only the oracle and the sanitiser were scored. |

## Known gap (not hidden in the cases)
Bare "1.5m", "2m" and number words are not read by the amount guard, so intake budgets written that way are dropped. The four affected cases are marked `readable: false` and the quality check skips them. They are on the Prompts 141 to 143 list.

## One live run, 2 dollar cap
Run in your own PowerShell window, from `C:\Users\ADMIN\AskAlert-Reversed`. The key is read from the window and never written anywhere.

```powershell
$env:EVAL_LIVE = "1"
$env:EVAL_MODELS = "claude-haiku-5-5,claude-sonnet-5-5"
$env:EVAL_PRICES = "claude-haiku-5-5:0.10:0.50,claude-sonnet-5-5:2:10"
$env:EVAL_CAP_USD = "2"
pnpm --filter @askalert/agent eval:roles:live
```

The cap is shared: what Haiku spends is taken from what Sonnet may spend. Expected cost is well under 1 dollar for both. The output file `packages/agent/evals-out/roles-<model>-<date>.json` holds pass flags and labels only, no input, answer or figure. A failed preflight, a failed call, zero tokens or a hit cap marks the run INVALID.
