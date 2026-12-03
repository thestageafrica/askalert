The ClamAV scanner is built, but it isn't running yet. Until you deploy it, every upload still works and shows "Not scanned. A person will check it." with the reason for admins. The 2 MB limit, the new database migration, the scan job and the web changes are all live.

Docker and the Fly command-line tool aren't installed on this machine, so I couldn't build or run the scanner container. I tested the scanner app against a fake ClamAV that speaks the same protocol, but nothing has run against real ClamAV. Your first deploy on Fly is the first real test.

## What changed
- **2 MB limit:** It is enforced in the app, the database check, the upload check and the storage bucket. A test fails if those numbers drift apart.
- **Where the limit shows:** A PDF over 2 MB is rejected with "That file is over 2 MB. Choose a smaller file, or take a photo of the page." A photo over 15 MB is rejected before processing.
- **Photos:** I shrink phone photos to 2 MB or less instead of rejecting them. Most phone photos are bigger than 2 MB, so rejecting them would block most vendors. A photo that can't be shrunk under 2 MB is rejected with a clear note. If you want a hard reject of any file over 2 MB, say so.
- **Scanner app (`apps/scanner`):** It runs ClamAV with a small web server, protected by a shared token. It never stores files and logs only size and result.
- **Scan job in `process-jobs`:** An upload queues a scan only once a scanner address is set. The job sends the file to the scanner and records the result. Only a real clean answer marks a file clean.
- **If the scanner is down:** The job retries up to 5 times. After that the file is marked "not scanned" with a reason such as "The virus scanner could not be reached." It never blocks the upload, and approval is not blocked either.
- **Admin rescan:** `request_vendor_document_rescan` lets an admin re-queue a file that wasn't scanned. `documentScanDetail` returns the chip text and the reason. The admin screen that shows them is Prompt 72.
- **Migration `20260360000001` is applied to production,** with a down file in `supabase/rollbacks`. I also deployed `process-jobs` and the web app (https://3f96b4a9.askalert.pages.dev). The admin app wasn't touched.

## To switch scanning on
The steps are in `DEPLOY.md` under "Document scanner":
1. Make a long random token.
2. Deploy `apps/scanner` to Fly.io. It needs about 2 GB of memory, roughly $13 a month.
3. Set `VENDOR_SCANNER_TOKEN` on the Edge Function and redeploy `process-jobs`.
4. Insert the scanner address as `vendor_scanner_url` in `app_runtime_config`.
5. Test it with the EICAR test string in a file named `.pdf`. It must come back "rejected".

## Checks
- Typecheck and lint pass for all 28 packages.
- The new tests pass: 23 for the scan logic, 20 for the scanner app, and the web document tests.
- Three tests still fail in code I didn't touch:
  - `core` `entitlements.test.ts` ("allows a second service area on vendor free, blocks a third").
  - `admin` `plan-admin.test.ts` ("previews vendor service location caps").
  - `channels` `vendor-quote-parse.test.ts` ("parses 6k per head").
- The two plan-cap failures look related. I haven't fixed any of them.

## Notes and gaps
- No new npm package. The scanner reuses `@types/node` at the version the repo already uses, and `pnpm-lock.yaml` has a new entry for the app.
- A scan job that crashes completely leaves the file in "uploaded" and blocks approval until you re-queue it. The admin rescan covers this.
- The WhatsApp media path still has its own always-clean placeholder in `packages/channels`. I left it alone. It could use the same scanner later.

Prompt 71 is next.