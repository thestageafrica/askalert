/**
 * The one place that decides what a web link looks like. Email, WhatsApp, push, in-app notices and templates all build
 * their links here. The site is a static export, so a link must be a page that exists in the build: query-string
 * detail pages (`/app/request/open/?id=<id>`), never `/app/request/<id>`.
 *
 * SOURCE OF TRUTH: packages/core/src/web-links.ts. The copies in packages/emails/src and the Edge Functions' shared folder
 * are written by pnpm emails:sync-edge and a test fails if they differ.
 * No imports, so the Edge Functions get the same file.
 * `normalizeWebPath` also repairs the old shapes that were already sent or stored. The 404 page uses it to redirect.
 */

export const DEFAULT_SITE_URL = 'https://www.askalert.com';

const encode = (value: string): string => encodeURIComponent(value);

/** Every page the static export serves for buyers and vendors. Anything else is a dead link. */
export const SERVED_PATHS: readonly string[] = [
  '/app/',
  '/app/account/',
  '/app/account/blocked/',
  '/app/account/security/',
  '/app/ask/',
  '/app/become-a-vendor/',
  '/app/blog/',
  '/app/bookings/',
  '/app/chat/open/',
  '/app/chats/',
  '/app/club/',
  '/app/club/item/',
  '/app/credits/',
  '/app/disputes/',
  '/app/help/',
  '/app/invoices/',
  '/app/menu/',
  '/app/new/',
  '/app/notifications/',
  '/app/notifications/settings/',
  '/app/payment/return/',
  '/app/plan/',
  '/app/plug/',
  '/app/prize-draw/',
  '/app/recruiter/',
  '/app/request/done/',
  '/app/request/open/',
  '/app/requests/',
  '/app/saved/',
  '/app/services/',
  '/app/usage/',
  '/app/vendor/',
  '/checkout/',
  '/leaving/',
  '/unsubscribe/',
  '/vendor/',
  '/vendor/account/',
  '/vendor/account/blocked/',
  '/vendor/account/payout/',
  '/vendor/availability/',
  '/vendor/blog/',
  '/vendor/bookings/',
  '/vendor/bookings/detail/',
  '/vendor/chat/',
  '/vendor/chat/open/',
  '/vendor/club/',
  '/vendor/club/item/',
  '/vendor/credits/',
  '/vendor/disputes/',
  '/vendor/earnings/',
  '/vendor/invoices/',
  '/vendor/leads/',
  '/vendor/menu/',
  '/vendor/notifications/',
  '/vendor/notifications/settings/',
  '/vendor/onboarding/',
  '/vendor/plan/',
  '/vendor/plug/',
  '/vendor/prize-draw/',
  '/vendor/profile/',
  '/vendor/quotes/',
  '/vendor/rate-cards/',
  '/vendor/services/',
  '/vendor/usage/',
];

/** Notification settings for each side. This is the "Manage notifications" link in every email footer. */
export const NOTIFICATION_SETTINGS_PATH = {
  buyer: '/app/notifications/settings/',
  vendor: '/vendor/notifications/settings/',
} as const;

export const webLinks = {
  request: (requestId: string): string => `/app/request/open/?id=${encode(requestId)}`,
  requestDone: (requestId: string, quoteId?: string): string =>
    `/app/request/done/?id=${encode(requestId)}${quoteId ? `&quote=${encode(quoteId)}` : ''}`,
  requests: (): string => '/app/requests/',
  quote: (requestId: string, quoteId?: string): string =>
    `/app/request/open/?id=${encode(requestId)}${quoteId ? `&quote=${encode(quoteId)}` : ''}`,
  booking: (bookingId: string): string => `/app/bookings/?id=${encode(bookingId)}`,
  chat: (chatId: string): string => `/app/chat/open/?id=${encode(chatId)}`,
  payment: (reference: string): string => `/app/payment/return/?tx_ref=${encode(reference)}`,
  invoice: (paymentId: string): string => `/checkout/?id=${encode(paymentId)}`,
  review: (requestId: string): string => `/app/request/done/?id=${encode(requestId)}`,
  account: (): string => '/app/account/',
  plan: (): string => '/app/plan/',
  credits: (): string => '/app/credits/',
  help: (): string => '/app/help/',
  notificationSettings: (mode: 'buyer' | 'vendor' = 'buyer'): string => NOTIFICATION_SETTINGS_PATH[mode],
  vendor: {
    home: (): string => '/vendor/',
    lead: (leadId: string): string => `/vendor/leads/?lead=${encode(leadId)}`,
    leads: (): string => '/vendor/leads/',
    quotes: (): string => '/vendor/quotes/',
    booking: (bookingId: string): string => `/vendor/bookings/detail/?id=${encode(bookingId)}`,
    bookings: (): string => '/vendor/bookings/',
    chat: (conversationId: string): string => `/vendor/chat/open/?id=${encode(conversationId)}`,
    earnings: (): string => '/vendor/earnings/',
    payout: (): string => '/vendor/account/payout/',
    plan: (): string => '/vendor/plan/',
    credits: (): string => '/vendor/credits/',
    profile: (): string => '/vendor/profile/',
    account: (): string => '/vendor/account/',
    onboarding: (): string => '/vendor/onboarding/',
    /** There is one help page, shared by buyers and vendors. */
    help: (): string => '/app/help/',
  },
} as const;

const UUID_OR_ID = '([A-Za-z0-9_-]{1,80})';

type Rewrite = { shape: string; test: RegExp; to: (match: RegExpMatchArray) => string };

/**
 * Old shapes that were written into links, notices and messages at some point, and where each one goes now.
 * Order matters: the first match wins.
 */
export const OLD_LINK_SHAPES: readonly Rewrite[] = [
  {
    shape: '/app/request/<id>/success',
    test: new RegExp(`^/app/request/${UUID_OR_ID}/success/?$`),
    to: (m) => webLinks.requestDone(m[1]!),
  },
  {
    shape: '/app/request/<id>',
    test: new RegExp(`^/app/request/(?!open/?$|done/?$)${UUID_OR_ID}/?$`),
    to: (m) => webLinks.request(m[1]!),
  },
  {
    shape: '/app/chat/<id>',
    test: new RegExp(`^/app/chat/(?!open/?$)${UUID_OR_ID}/?$`),
    to: (m) => webLinks.chat(m[1]!),
  },
  {
    // The id in this old link was a booking id, which cannot be turned into a request id without the database. The
    // database repairs stored links properly (notification_fixed_link). A link already sent lands on the request list.
    shape: '/app/requests/detail/?id=<booking>',
    test: /^\/app\/requests\/detail\/?(\?|$)/,
    to: () => webLinks.requests(),
  },
  {
    shape: '/app/invoice/?id=<payment>',
    test: /^\/app\/invoice\/?\?id=([^&#]+)/,
    to: (m) => `/checkout/?id=${m[1]!}`,
  },
  { shape: '/app/?tab=plan', test: /^\/app\/?\?tab=plan\b/, to: () => webLinks.plan() },
  { shape: '/app/?tab=credits', test: /^\/app\/?\?tab=credits\b/, to: () => webLinks.credits() },
  { shape: '/app/?help=1', test: /^\/app\/?\?help=/, to: () => webLinks.help() },
  { shape: '/app/claims/', test: /^\/app\/claims\/?$/, to: () => '/app/disputes/' },
  { shape: '/app/chats/<id>', test: new RegExp(`^/app/chats/${UUID_OR_ID}/?$`), to: (m) => webLinks.chat(m[1]!) },
  { shape: '/vendor/?tab=home', test: /^\/vendor\/?\?tab=home\b/, to: () => webLinks.vendor.home() },
  { shape: '/vendor/?tab=profile', test: /^\/vendor\/?\?tab=profile\b/, to: () => webLinks.vendor.profile() },
  { shape: '/vendor/bank-account/', test: /^\/vendor\/bank-account\/?$/, to: () => webLinks.vendor.payout() },
  { shape: '/vendor/help/', test: /^\/vendor\/help\/?$/, to: () => webLinks.help() },
];

/** The shapes this file knows how to repair, for tests and for the report. */
export const OLD_LINK_SHAPE_NAMES: readonly string[] = OLD_LINK_SHAPES.map((rule) => rule.shape);

/** True when the path (without query) is a page the static export serves. */
export function isServedPath(path: string): boolean {
  const bare = (path.split('?')[0] ?? '').split('#')[0] ?? '';
  const withSlash = bare.endsWith('/') ? bare : `${bare}/`;
  // /app/new/<category>/ is prebuilt for every category.
  return SERVED_PATHS.includes(withSlash) || /^\/app\/new\/[a-z0-9-]+\/$/.test(withSlash);
}

/**
 * Repair a site path: an old shape becomes the new one, anything that is already served is returned with a trailing
 * slash, and anything else returns null so the caller can fall back to a safe page.
 */
export function normalizeWebPath(input: string): string | null {
  const raw = input.trim();
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  for (const rule of OLD_LINK_SHAPES) {
    const match = raw.match(rule.test);
    if (match) return rule.to(match);
  }
  if (!isServedPath(raw)) return null;
  const [path = '', ...rest] = raw.split('?');
  const withSlash = path.endsWith('/') ? path : `${path}/`;
  return rest.length ? `${withSlash}?${rest.join('?')}` : withSlash;
}

/** A path that is always safe to put in a message: repaired, or the fallback page. */
export function safeWebPath(input: string | null | undefined, fallback: string = '/app/'): string {
  return (input ? normalizeWebPath(input) : null) ?? fallback;
}

/** Absolute URL for a site path. Only a repaired, served path is ever turned into a URL. */
export function absoluteWebUrl(path: string, siteUrl: string = DEFAULT_SITE_URL, fallback: string = '/app/'): string {
  return `${siteUrl.replace(/\/$/, '')}${safeWebPath(path, fallback)}`;
}
