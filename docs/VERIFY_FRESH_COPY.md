# Run verify:db in a fresh copy

`tools/verify` is not part of the pnpm workspace. `pnpm install` never installs its tools (Postgres, Deno, `pg`), so in a fresh copy
`pnpm verify:db` stops with `Cannot find package 'embedded-postgres'`. They need one install of their own, in every new copy.

Windows only: the check uses the Windows builds of Postgres and Deno. No Docker is needed. Keep the internet on.

## The commands

PowerShell, one at a time. Go on only if the one before ended without an error.

1. Make the copy, from the main folder. Use the commit named in `docs/DEPLOY_MANIFEST.md` for the round. Skip this if the copy exists.

   ```powershell
   git worktree add --detach C:\vf COMMIT
   ```

2. Go into it. Every command below runs from here, not from `tools\verify`.

   ```powershell
   Set-Location C:\vf
   ```

3. Install the app's packages.

   ```powershell
   pnpm install --frozen-lockfile
   ```

4. Install the check's own tools. This is the missing step. It writes only to `C:\vf\tools\verify\node_modules`.

   ```powershell
   npm ci --prefix tools/verify
   ```

5. Build the shared packages. The check first rebuilds the Edge Function bundles to compare them, and that needs these. Skip it if
   `pnpm build` already passed in this copy.

   ```powershell
   pnpm exec turbo run build --filter="./packages/*"
   ```

6. Make sure no filter is left over. A run with a filter does not count before a deploy.

   ```powershell
   Remove-Item Env:VERIFY_ONLY, Env:VERIFY_SKIP_MIGRATIONS, Env:VERIFY_SKIP_BUNDLE_CHECK -ErrorAction SilentlyContinue
   ```

7. Run the check.

   ```powershell
   pnpm verify:db
   ```

## How long

| Step | Time |
|---|---|
| 4 | About 1 minute, 207 MB on disk. Measured on this computer on 30 December 2026: 58 seconds. Another try was slower and was stopped after 110 seconds, so allow 3 minutes |
| 3, 5 and 7 | Not measured for this page |

`pnpm verify:setup` does the same as step 4 with `npm install`. `npm ci` is better here: it installs exactly the versions in
`tools/verify/package-lock.json` and never changes that file.
