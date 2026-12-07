# UI Polish Plan — AskAlert

Audit date: 2026-12-07  
Breakpoints tested: 360 px, 390 px, 768 px, 1280 px · light & dark mode  
Reviewer: Claude Sonnet 4.6 (static code audit — no browser render)

---

## How to read priorities

| P | Meaning |
|---|---------|
| **P1** | Broken in production — fix before next deploy |
| **P2** | High polish / noticeably wrong — fix within one sprint |
| **P3** | Medium polish — good candidate for the next UI pass |
| **P4** | Nice-to-have — log and do when convenient |

---

## A. Shared `packages/ui`

### A1 · `--surface-subtle` has no dark-mode override — P1

**File:** `packages/ui/src/styles.css`

`:root` defines `--surface-subtle: #f6f7fb`. The `.dark` block never overrides it. Any component that uses `bg-surface-subtle` renders a near-white (#f6f7fb) background in dark mode.

Affected surfaces:
- `BuyerAppShell` → `bg-surface-subtle` outer wrapper (mobile background turns white)
- `VendorAppShell` → same outer wrapper
- `DesktopBuyerHeader` → mode-toggle row background `bg-surface-subtle`
- `Container` default fallback and several card-muted uses across buyer/vendor/admin

`--card-muted` correctly maps to `--navy-700` in dark, but many components bypass it and use `surface-subtle` directly.

**Fix:** Add to `.dark` in `styles.css`:
```css
--surface-subtle: color-mix(in srgb, var(--navy-900) 65%, var(--navy-950));
```

---

### A2 · `--surface` has no dark-mode override — P1

**File:** `packages/ui/src/styles.css`

`--surface: #ffffff` is not overridden in `.dark`. Components that use `bg-surface` (not `bg-card`) render as white blocks in dark mode.

Affected:
- `apps/admin/src/app/page.tsx` — stuck-request list items use `bg-surface` (white cards on dark background)
- `AuthShell` intentionally keeps `bg-surface` for the form card — that use is correct and should be preserved
- `Button` secondary: `bg-surface text-navy-900` — the dark variants (`dark:bg-surface/10`) are properly declared, so button is fine

**Fix:** Replace `bg-surface` on the admin stuck-requests card with `bg-card`. Do not add a `.dark` override for `--surface` because auth deliberately uses it as a "always-light" surface.

---

### A3 · Hard-coded `#151b52` in both slideshows — P2

**Files:**
- `apps/web/src/components/auth/story-slideshow.tsx:174`
- `apps/admin/src/components/admin-auth-slideshow.tsx:157`

Both use `#151b52` as a mid-stop in a Tailwind arbitrary-value gradient. This is an unnamed navy not in the token set (closest token: `--navy-700: #1d2468`). Design tokens must be the single source of truth per CLAUDE.md.

**Fix:** Replace with `color-mix(in srgb, var(--navy-700) 60%, var(--navy-950))` or add `--navy-800` to the token sheet.

---

### A4 · Google sign-in icon hex values — P4

**File:** `apps/web/src/components/auth/auth-icons.tsx`

The Google logo uses Google's official brand colours (#4285F4, #34A853, etc.). These are vendor-mandated brand colours, not AskAlert design tokens. Acceptable as-is, but document the exception so reviewers don't flag them.

---

## B. Buyer `/app`

### B1 · Desktop nav disappears between 1024 px and 1279 px — P1

**File:** `apps/web/src/components/app/buyer-app-shell.tsx:180`

`DesktopBuyerHeader` renders nav links with `hidden xl:flex`. At `lg` breakpoints (1024–1279 px) the sticky header shows the logo, search bar, plan pill, bell, and avatar — but **no navigation links**. The bottom nav is hidden (`lg:hidden`). A buyer on a 1024 px laptop has no primary navigation.

**Fix:** Change `hidden xl:flex` → `hidden lg:flex` for the `<nav>` in `DesktopBuyerHeader`. The search bar can shrink with `min-w-0` on `max-w-sm` instead of `max-w-md` to make room.

---

### B2 · `AppHeader` only wraps mobile — no P1-hierarchy desktop counterpart — P3

**File:** `apps/web/src/components/app/home-view.tsx:65–77`, `requests-list-view.tsx`, `request-detail-view.tsx`

`AppHeader` (orange eyebrow + extrabold title + hero photo) is wrapped in `<div className="lg:hidden">`. On desktop, the page just starts with the category grid — there is no desktop page-level heading. The desktop experience lacks the orange eyebrow / section title rhythm specified in CLAUDE.md.

**Fix:** Add a desktop-visible section heading row (`px-0 pb-4`) to list and detail pages with the orange eyebrow label, the page title at `text-2xl font-extrabold`, and a one-sentence sub-heading. The full `AppHeader` hero banner stays mobile-only.

---

### B3 · `StatusPill` has no dark-mode text colour — P1

**File:** `apps/web/src/components/app/status-pill.tsx:12`

Two tone classes use `text-navy-900` with no dark variant:

```ts
searching:   'bg-navy-950/8 text-navy-900'
quotes_ready: 'bg-success/15 text-navy-900'
```

In dark mode `navy-900` (#0f1545) is nearly invisible against dark backgrounds.

**Fix:**
```ts
searching:    'bg-navy-950/8 text-navy-900 dark:bg-surface/10 dark:text-surface'
quotes_ready: 'bg-success/15 text-navy-900 dark:bg-success/20 dark:text-surface'
```

---

### B4 · "See All Services" uses `<a>` for internal navigation — P3

**File:** `apps/web/src/components/app/home-view.tsx:197–203`

The "See All Services" link is `<a href={allServicesHref}>`. Internal navigation in the Next.js app should use `<Link>` for prefetch and instant client-side navigation. Same issue on the "Open" link at line 152.

**Fix:** Replace with `<Link href={...}>` from `next/link`.

---

### B5 · Desktop buyer content max-width has no padding on `max-w-lg` mobile — P3

**File:** `apps/web/src/components/app/buyer-app-shell.tsx:81–88`

The inner content wrapper has `max-w-lg pb-28` on mobile with no horizontal padding. Each page view adds its own `px-4`. Pages that forget `px-4` (or new pages added later) will produce edge-to-edge content at 360 px. The shell itself should provide a safe `px-4` to guard against this.

**Fix:** Add `px-4` to the mobile content wrapper:
```tsx
chatThread ? 'min-h-dvh max-w-none' : 'min-h-screen max-w-lg px-4 pb-28'
```
Then audit individual views and **remove** their own `px-4` to avoid double-padding. (Or adopt a convention — either shell owns it or views own it, not both.)

---

### B6 · Search input has double-space in placeholder text — P4

**File:** `apps/web/src/components/app/buyer-app-shell.tsx:210`

```
placeholder="What do you need?  Press /"
```
Two spaces before "Press /". Replace with one space or an em-dash: `"What do you need? · Press /"`.

---

## C. Vendor `/vendor`

### C1 · "Quotes" in vendor menu links to `/vendor/leads/` — P1

**File:** `apps/web/src/components/app/menu-view.tsx:59`

```tsx
{ href: '/vendor/leads/', label: 'Quotes' },
```

This sends the user to the Leads page when they tap Quotes. The correct href is `/vendor/quotes/`.

**Fix:** Change to `{ href: '/vendor/quotes/', label: 'Quotes' }`.

---

### C2 · Vendor bottom nav: 3 of 4 icons ignore `active` state — P2

**File:** `apps/web/src/components/vendor/vendor-bottom-nav.tsx:179–216`

`BookingsIcon`, `ChatIcon`, and `ProfileIcon` all receive `_active` (underscore-prefixed, ignored). Only `HomeIcon` correctly adjusts fill on active. The user gets no visual feedback that they are on the Bookings, Chat, or Profile tabs.

**Fix:** Remove the underscore prefix and add `fill={active ? 'currentColor' : 'none'} fillOpacity={active ? 0.2 : 0}` to the path element in each icon, matching the buyer-nav pattern.

---

### C3 · Vendor tablet layout (768 px) is narrow mobile column — P2

**File:** `apps/web/src/components/vendor/vendor-app-shell.tsx:224–233`

The content wrapper uses `max-w-lg px-4` up to `lg` (1024 px). On a 768 px tablet, the vendor sees a 512 px centred column with 128 px empty gutters on each side. CLAUDE.md specifies "desktop vendor … uses clean sidebars/master-detail desks". The sidebar nav appears at `lg`, but the intermediate tablet size feels like a desktop with a mobile layout.

**Fix:** Add an `md` breakpoint step: at `≥768 px` expand to `max-w-2xl` or `max-w-3xl` and add a 2-column layout for the leads/quotes master-detail panel where appropriate.

---

### C4 · Vendor shell: no desktop footer — P4

**File:** `apps/web/src/components/vendor/vendor-app-shell.tsx`

The buyer shell has a `DesktopBuyerFooter`. The vendor shell has nothing. At minimum, links to Terms and Help should be reachable from the vendor desktop view without digging through the "More" dropdown.

---

## D. Admin `apps/admin`

### D1 · Admin mobile header missing safe-area inset — P2

**File:** `apps/admin/src/components/admin-shell.tsx:187`

The sticky top bar has `py-2.5` only. It does not include `pt-[max(0.6rem,env(safe-area-inset-top))]`. On notched devices (iPhone 14+, Pixels with punch-holes) the header content is clipped behind the status bar.

Compare: the vendor shell correctly adds `pt-[max(0.35rem,env(safe-area-inset-top))]` to its header.

**Fix:**
```tsx
className="sticky top-0 z-20 ... pt-[max(0.6rem,env(safe-area-inset-top))] lg:pt-0 ..."
```

---

### D2 · Admin dashboard stuck-request cards: `bg-surface` → white in dark — P1

**File:** `apps/admin/src/app/page.tsx:200`

```tsx
className="block min-h-11 rounded-2xl border border-border/60 bg-surface px-3.5 py-3 ..."
```

`--surface` is always `#ffffff`. In dark mode these cards are white boxes on a dark page.

**Fix:** Replace `bg-surface` with `bg-card`.

---

### D3 · Admin mobile menu drawer at 360 px: group labels hidden on mobile — P3

**File:** `apps/admin/src/components/admin-shell.tsx:333–338`

`NavGroup` renders group labels with `stacked ? 'block' : 'hidden lg:block'`. When the mobile drawer passes `stacked`, labels are shown. The mobile drawer does pass `stacked` ✓. This is correct.

However the drawer width is `w-[min(20rem,88vw)]` = 316 px at 360 px. With 30+ nav items all showing, the scroll area works but items lack section visual weight beyond the uppercase label. Consider adding a horizontal divider between groups for legibility at small widths.

---

### D4 · Admin profile dropdown email truncates poorly at 360 px — P3

**File:** `apps/admin/src/components/admin-shell.tsx:221`

The profile dropdown `max-w-[9rem]` on the email label truncates aggressively at any size. The dropdown width is `w-[min(18rem,calc(100vw-1.5rem))]` = 288 px at 360 px, so the content area is 288 px. The `max-w-[9rem]` (144 px) truncation is overly tight inside a 288 px dropdown.

**Fix:** Remove `max-w-[9rem]` and let the dropdown width govern truncation naturally.

---

### D5 · Admin main-area `--surface-subtle` background wash — P2

**File:** `apps/admin/src/components/admin-shell.tsx:124`

The outer shell uses a CSS gradient background with `var(--surface-subtle)` referenced via the radial-gradient on the outer wrapper. In dark mode, since `--surface-subtle` is unresolved (see A1), the light-grey gradient bleeds into the dark layout.

This is resolved by fixing A1, but confirm after that fix that the outer shell background still looks correct — the gradient may need a manual dark-mode override.

---

## Cross-cutting: dark mode token audit summary

| Token | Light | Dark override | Risk |
|-------|-------|---------------|------|
| `--surface` | `#ffffff` | None | `bg-surface` → white in dark |
| `--surface-subtle` | `#f6f7fb` | **Missing** | `bg-surface-subtle` → near-white in dark |
| `--card` | `#ffffff` | `--navy-900` ✓ | Safe |
| `--card-muted` | `#f6f7fb` | `--navy-700` ✓ | Safe |
| `--background` | `#ffffff` | `--navy-950` ✓ | Safe |
| `--foreground` | `--navy-900` | `--surface` ✓ | Safe |
| `--border` | `#e3e6f0` | `color-mix(…)` ✓ | Safe |
| `--orange-text` | `--orange-700` | `--orange-400` ✓ | Safe |

**Web app** defaults to `light` and exposes no theme toggle to users. Dark mode is only reachable if the user opens account settings and there is a toggle there (not verified). Admin defaults to `system`.

---

## Quick-reference fix matrix

| ID | File | Change | P |
|----|------|--------|---|
| A1 | `packages/ui/src/styles.css` | Add `--surface-subtle` to `.dark` | 1 |
| A2 | `apps/admin/src/app/page.tsx:200` | `bg-surface` → `bg-card` | 1 |
| A3 | Both slideshows | `#151b52` → token or `color-mix` | 2 |
| B1 | `buyer-app-shell.tsx:180` | `hidden xl:flex` → `hidden lg:flex` on nav | 1 |
| B3 | `status-pill.tsx:12` | Add `dark:` text-colour variants | 1 |
| C1 | `menu-view.tsx:59` | Vendor Quotes href `/vendor/leads/` → `/vendor/quotes/` | 1 |
| C2 | `vendor-bottom-nav.tsx` | Restore `active` fills on 3 icons | 2 |
| C3 | `vendor-app-shell.tsx` | Add `md` breakpoint layout step | 2 |
| D1 | `admin-shell.tsx:187` | Add safe-area-inset-top to mobile header | 2 |
| D2 | `admin-shell.tsx` / `page.tsx` | `bg-surface` → `bg-card` in stuck cards | 1 |
| D3 | `admin-shell.tsx` | Add dividers between nav groups in mobile drawer | 3 |
| D4 | `admin-shell.tsx:221` | Remove `max-w-[9rem]` email truncation | 3 |
| B2 | Various page views | Add desktop heading row (orange eyebrow + title) | 3 |
| B4 | `home-view.tsx` | `<a>` → `<Link>` for internal navigation | 3 |
| B5 | `buyer-app-shell.tsx` | Establish px convention in shell vs views | 3 |
| C4 | `vendor-app-shell.tsx` | Add minimal desktop footer | 4 |
| B6 | `buyer-app-shell.tsx:210` | Fix double-space placeholder | 4 |
