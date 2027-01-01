# City names written into the app

A list for growing beyond Lagos. Nothing here was changed, except the four lines marked **done** (migration 537). Times shown as "Lagos time" are a clock, not a place, and are left out. Marketing pages are listed apart, because they are meant to name the city now.

There is one setting today: **Admin, Usage costs and limits, Plug Track, Area name** (`platform.area_name`, empty by default). The items below can read the same setting later.

## In the database

| Where | Words | Should become |
|---|---|---|
| `plug_share_text` | "trusted vendors in Lekki" | **Done.** No city; `{area}` is optional |
| `buyer_list_request_timeline_pre97` | "Usually 1 to 2 hours in Lekki." | **Done.** "Usually 1 to 2 hours." |
| `admin_prize_fulfil` | "Your prize is ready for pickup in Lekki" | The pickup place, from a setting |
| `club_status_notice`, `admin_add_club_milestone` | "arrived at the Lagos hub" | **Done** (migration 548). The hub name in Ivy Club, Settings |
| `request_build_summary` | ", Lagos" after the area | The state of the area, from the areas table |

## In the app people use

| File | Words |
|---|---|
| `components/app/app-header.tsx` | **Done.** The place pill is gone |
| `components/app/home-view.tsx` | **Done.** No place is named |
| `components/app/buyer-app-shell.tsx` | **Done.** "Ask. Alert. Delivered." |
| `components/auth/auth-shell.tsx`, `app/vendor/profile/page.tsx` | "Ask. Alert. Delivered. · Lagos, Nigeria" |
| `components/app/help-view.tsx` | **Done.** "A person on our team reads it" |
| `components/app/prize-claim.tsx`, `lib/plug/prize.ts` | "pick it up in Lekki" |
| `components/club/home-entry.tsx`, `components/club/parts.tsx` | Lagos hub. **Done** (migration 548) |
| `components/auth/consent-fields.tsx` | "product tips and Lagos launch updates" (consent wording: needs the lawyer) |
| `components/app/become-vendor-view.tsx`, `app/app/become-a-vendor/page.tsx` | "Lekki and Victoria Island" |
| `lib/auth/story-slides.ts` | The sign-in story |
| `lib/app/request-steps.ts` | The popular areas in a request |
| `lib/vendor/vendor-invite.ts`, `lib/vendor/vendor-quotes-remote.ts`, `lib/vendor/vendor-demo-mode.ts` | Invite words, a fallback place, demo records |
| `components/channel-landing.tsx`, `components/invite-landing.tsx`, `components/vendor-join.tsx` | Public pages behind a shared link |

## In Admin

| File | Words |
|---|---|
| `components/admin-shell.tsx` | "Lagos operations console" |
| `lib/prize-admin.ts` | "Ready for pickup in Lekki" |
| `lib/places.ts` | The map link starts from Lagos |
| `components/supply/research.tsx`, `components/conversation/capture-simulator.tsx` | Example texts |

## For the assistant and shared code

| File | Words |
|---|---|
| `packages/agent/src` (`turn-prompt.ts`, `prompts.ts`) | The assistant is told it works in Lagos. Change with the tests in `src/evals` |
| `packages/core/src/simulated-vendors.ts` | Demo vendors |

## Marketing pages, left as they are

`app/page.tsx`, `app/layout.tsx`, `app/manifest.ts`, `app/join/page.tsx`, `app/plans/page.tsx`, `lib/site.ts`, `components/landing/categories.tsx`, `faq.tsx` and `hero.tsx`.
