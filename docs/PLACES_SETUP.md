# Google Places: how to set it up

Everything here is OFF, and every monthly cap is 0. Nothing calls Google until you do all of the steps below.

There are three uses. Each has its own switch (Admin, Settings, Features) and its own cap (Admin, Usage costs and limits, Google Places).

| Use | Who | Switch | Caps |
| --- | --- | --- | --- |
| Find my business on Google, at vendor sign-up | Vendors | `places_autocomplete_enabled` | Find my business |
| Check Google listing, on the vendor review page | Operations, super admin | `places_check_enabled` | Listing check |
| Search Google, in Finding vendors | Operations, super admin | `places_research_enabled` | Staff search, and Show contact (its own cap) |

What we keep: the place id, and only what a person typed. Never the name, address or phone from Google, and not the answer of a check.

## 1. Make the key

1. Open <https://console.cloud.google.com> and make a project for AskAlert only.
2. Billing: link a billing account to the project.
3. APIs and services, Library: turn on **Places API (New)**. Do not turn on the old "Places API".
4. APIs and services, Credentials: Create credentials, API key.
5. Open the key. Under **API restrictions** pick "Restrict key" and tick only **Places API (New)**. Save.
6. Leave **Application restrictions** at "None". Supabase calls Google from addresses that change, so an address limit would break it. The key is safe because it never reaches a browser.

## 2. Limit what it can cost, at Google

1. APIs and services, Places API (New), **Quotas**: set a small number of requests per day for Autocomplete, Place Details and Text Search. This stops the cost even if our own cap is wrong.
2. Billing, **Budgets and alerts**: make a budget for this project with emails at 50%, 80% and 100%. A budget only sends emails. It does not stop anything.

## 3. Put the key in Supabase

The key is typed where nobody can see it, and it is not kept in the command history.

```powershell
$s = Read-Host "Google Places key" -AsSecureString; npx supabase secrets set "GOOGLE_PLACES_KEY=$([Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)))"; Remove-Variable s
```

Then deploy the function `places` (see docs/DEPLOY_MANIFEST.md).

## 4. On the day you turn a switch on

Google changes its prices and rules. Read these pages on that day and fill in the table.

- Prices and free requests: <https://developers.google.com/maps/billing-and-pricing/pricing>
- Sessions: <https://developers.google.com/maps/documentation/places/web-service/session-pricing>
- Rules for showing and keeping: <https://developers.google.com/maps/documentation/places/web-service/policies>

| Our name | Google's name for it | Read on 30 December 2026: free a month | Price of the next 1,000 | Date you checked | Free now | Price now |
| --- | --- | --- | --- | --- | --- | --- |
| Find my business | Autocomplete Requests | 10,000 | $2.83 | | | |
| End of a vendor's search | Place Details Essentials (IDs Only) | No limit | $0 | | | |
| Listing check | Place Details Enterprise | 1,000 | $20.00 | | | |
| Staff search | Text Search Pro | 5,000 | $32.00 | | | |
| Show contact | Place Details Enterprise | 1,000 | $20.00 | | | |

The listing check and Show contact share the same 1,000 free requests at Google.

**One thing is different from the plan.** The plan said that ending a vendor's search with a request for the id alone keeps the session free. Google's page
now says the last request is free, but each search request in that session is then billed as an Autocomplete Request, after the 10,000 free ones a month.
We still end the session this way, and we wait until the person stops typing before we ask. Keep the "Find my business" cap at or under the free number
and it costs nothing. The other way to end a session makes the search requests free but charges for the last request, at a much higher price for each vendor.

Then:

1. Type the caps. Start with less than the free number.
2. Type the price of 1,000 requests in naira for each use. It is only used for the estimate on Admin, Health, Google Places. The estimate leaves out the free requests.
3. Put Google's official logo in place of the words "Google Maps", if you want the logo. The words alone follow the rules where there is little room; Google prefers the
   logo. Download it from the policy page, do not change it, and show it 16 to 19 pixels high. The words are in `google-maps-mark.tsx` in both apps.
4. Turn on one switch, in Admin, Settings, Features.

## 5. While it is on

- Admin, Health, Google Places shows requests, caps and the estimated cost.
- At 80% of a cap, staff get a notice. At the cap it stops, with a clear message. Vendors then type their details as usual.
- One staff member and one vendor each have a daily limit too.
- A place id can go out of date. Google suggests asking for it again after 12 months. We do not do this yet.

## 6. Change the key

1. In Google Cloud, Credentials, make a second key with the same limits (step 1.5).
2. Run the command in step 3 with the new key.
3. Try one search. Then delete the old key.

## 7. Turn everything off at once

This takes the key away, so nothing can call Google, whatever the switches say:

```powershell
npx supabase secrets unset GOOGLE_PLACES_KEY
```

The screens then say that Google is not connected. Turn the three switches off too, so the boxes are hidden.
