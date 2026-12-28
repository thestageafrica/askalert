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
| @img/sharp-libvips-linuxmusl-x64 | 1.3.4 | LGPL-3.0-or-later | **No. The owner must decide.** |

## The build stops until this is decided

`apps/scanner/check-licences.mjs` runs while the image is built and stops it when a licence is not on the list in
`apps/scanner/licences.json`. libvips, the library sharp uses to read pictures, is LGPL-3.0. sharp cannot work without it.

What the LGPL means here, for your lawyer to confirm: AskAlert runs libvips unchanged, as a separate library, on its own
server. The LGPL's duties are about giving copies of the software to other people. Users of AskAlert get pictures, not the software.

To approve it, put this in `exceptions` in `apps/scanner/licences.json`, with your name and the date:

```json
{ "package": "@img/sharp-libvips-linuxmusl-x64", "licence": "LGPL-3.0-or-later", "approvedBy": "", "date": "", "reason": "Run unchanged on our own server, not given to anyone" }
```

ClamAV, which the image already had, is GPL-2.0 and comes from Alpine Linux, not npm. The check covers npm packages only.
