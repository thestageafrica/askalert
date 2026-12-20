# Payment state, read-only

Each numbered .sql file is complete on its own: paste one into the Supabase SQL editor and run it. Files 1 to 4 need the payment id put in
place of PUT-THE-PAYMENT-ID-HERE; the others need no edit. Nothing here changes data. Only status, error-code and shape columns and
counts are selected: no payloads, names, phone numbers or emails.

```
WHAT THE WEBHOOK ENDPOINT EXPECTS (compare with Flutterwave dashboard > Settings > Webhooks, TEST mode):
  URL      the Cloudflare Worker "askalert-edge-webhooks", path /flutterwave, POST only:
           https://<worker host>/flutterwave   (Worker name and routes: apps/edge-webhooks/wrangler.toml)
  Header   verif-hash: <exact secret hash>. The Worker compares it, exactly, with its secret FLW_SECRET_HASH.
           In the dashboard this is the "Secret hash" field next to the URL. A different value, or a
           missing header, makes the Worker answer 401 and nothing is forwarded.
  Events   only charge.completed, transfer.* and refund.* are forwarded; everything else is dropped as noise.
  Then     the Worker forwards to the ingest-webhook function (secret SUPABASE_FUNCTION_URL) with the header
           x-askalert-webhook-secret = WEBHOOK_SHARED_SECRET. The Worker answers Flutterwave 200 even when
           that forward fails (its body says upstreamOk:false), so Flutterwave's own webhook log shows
           "delivered" in that case and never retries. Part 6 shows whether anything arrived.
  Live and test are separate in the dashboard: the test-mode webhook needs its own URL and secret hash set.
```
