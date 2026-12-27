# Refused passwords

A new password (change or reset) is refused when it is shorter than 10 characters, longer than 72, on the list
below, contains "askalert", contains the account's email name (3 characters or more), or contains the WhatsApp
number without its country code. Comparison ignores case.
The sign-up screen does not use these rules: it has its own strength check, in the browser.

## The bundled list

- File: `supabase/functions/_shared/common-passwords.ts` (51 entries, server only; nothing reaches the web app)
- Source: https://raw.githubusercontent.com/danielmiessler/SecLists/913b327317496d062bcc7cace524aaad8a693be2/Passwords/Common-Credentials/10k-most-common.txt
- Repository: https://github.com/danielmiessler/SecLists
- Commit: `913b327317496d062bcc7cace524aaad8a693be2`
- SHA-256 of the downloaded file: `68782d6a4a19a4768d5f15dd66bd534e7a33055cc755411e33f16d18c50fdcce`
- Licence: MIT (below)

Kept: lines of 10 characters or more, lower-cased, duplicates removed. Our own additions are in
`extra-passwords.ts`.

To update: pick a new commit, download that file, check it is one password per line, and regenerate. Record the new
commit and SHA-256 here and at the top of the generated file.

## SecLists licence

```text
MIT License

Copyright (c) 2018 Daniel Miessler

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
