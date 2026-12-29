# Licences in the scanner service

`apps/scanner` installs two npm packages, pinned to exact versions, and what they need. Nothing else in AskAlert uses them.
The list below is what the Linux image installs. `apps/scanner/image/package-lock.json` holds the exact files.

| Package | Version | Licence | Permissive |
| --- | --- | --- | --- |
| sharp | 0.35.5 | Apache-2.0 | Yes |
| jsqr | 1.4.0 | Apache-2.0 | Yes |
| @img/colour | 1.1.0 | MIT | Yes |
| detect-libc | 2.1.2 | Apache-2.0 | Yes |
| semver | 7.8.6 | ISC | Yes |
| @img/sharp-linuxmusl-x64 | 0.35.5 | Apache-2.0 | Yes |
| @img/sharp-libvips-linuxmusl-x64 | 1.3.4 | LGPL-3.0-or-later | No. Approved by the owner, see below |

## The owner's decision

**Approved by the AskAlert owner on 29 December 2026:** libvips, LGPL-3.0-or-later, used through sharp, unmodified, in the server-side
scanner only, and not distributed. The decision is recorded in `apps/scanner/licences.json`, for this one package and licence.

`apps/scanner/check-licences.mjs` runs while the image is built and stops it when any other licence is not on the list there. The
approval no longer fits, and must be asked for again, if libvips is changed or if the scanner is given to anyone outside AskAlert.

npm also installs `@img/sharp-wasm32`, a WebAssembly copy of sharp with libvips inside it, and two packages only it needs. The image
never uses them, so the Dockerfile removes them before the check. The approval above does not cover that copy.

ClamAV, which the image already had, is GPL-2.0 and comes from Alpine Linux, not npm. The check covers npm packages only.
