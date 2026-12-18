/**
 * resolveLink — single source of truth for notification deep links.
 *
 * Rules (Block B):
 *  - Every notification row stores a path returned by resolveLink.
 *  - All paths end with `/` (static-export requirement).
 *  - Detail pages use query-string IDs: `/app/request/open/?id=<uuid>`.
 *  - Mode is required for any event that has different buyer vs vendor pages.
 *  - An unknown route returns undefined; callers fall back to the mode home.
 */

export type LinkMode = 'buyer' | 'vendor' | 'account';

export type RouteKey =
  // Buyer plan & credits
  | 'plan'
  | 'credits'
  | 'account'
  | 'help'
  | 'notifications'
  | 'home'
  // Buyer request / booking detail
  | 'request_detail'
  | 'booking_detail'
  | 'chat_thread'
  | 'payment_return'
  | 'invoice_detail'
  // Vendor
  | 'vendor_home'
  | 'vendor_plan'
  | 'vendor_credits'
  | 'vendor_profile'
  | 'vendor_earnings'
  | 'vendor_bookings'
  | 'vendor_leads'
  | 'vendor_notifications'
  | 'vendor_bank'
  | 'vendor_booking_detail';

export type LinkParams = {
  id?: string;
  txRef?: string;
};

/**
 * Returns a valid, trailing-slash path for the given route and mode,
 * or undefined if the route key is unknown.
 */
export function resolveLink(
  route: RouteKey,
  params: LinkParams = {},
  _mode?: LinkMode,
): string | undefined {
  const { id, txRef } = params;

  switch (route) {
    // ── Buyer ──────────────────────────────────────────────────────────────
    case 'home':
      return '/app/';
    case 'plan':
      return '/app/plan/';
    case 'credits':
      return '/app/credits/';
    case 'account':
      return '/app/account/';
    case 'help':
      return '/app/help/';
    case 'notifications':
      return '/app/notifications/';
    case 'request_detail':
      return id ? `/app/request/open/?id=${encodeURIComponent(id)}` : '/app/requests/';
    case 'booking_detail':
      return id ? `/app/request/open/?id=${encodeURIComponent(id)}` : '/app/bookings/';
    case 'chat_thread':
      return id ? `/app/chat/open/?id=${encodeURIComponent(id)}` : '/app/chats/';
    case 'payment_return':
      return txRef
        ? `/app/payment/return/?tx_ref=${encodeURIComponent(txRef)}`
        : '/app/plan/';
    case 'invoice_detail':
      return id ? `/app/invoices/?id=${encodeURIComponent(id)}` : '/app/invoices/';

    // ── Vendor ─────────────────────────────────────────────────────────────
    case 'vendor_home':
      return '/vendor/';
    case 'vendor_plan':
      return '/vendor/plan/';
    case 'vendor_credits':
      return '/vendor/credits/';
    case 'vendor_profile':
      return '/vendor/profile/';
    case 'vendor_earnings':
      return '/vendor/earnings/';
    case 'vendor_bookings':
      return '/vendor/bookings/';
    case 'vendor_leads':
      return '/vendor/leads/';
    case 'vendor_notifications':
      return '/vendor/notifications/';
    case 'vendor_bank':
      return '/vendor/profile/';
    case 'vendor_booking_detail':
      return id ? `/vendor/bookings/?id=${encodeURIComponent(id)}` : '/vendor/bookings/';

    default:
      return undefined;
  }
}

/**
 * Mode-first deep link: given an event_key and mode, returns the canonical
 * path. Unknown keys return the mode home.
 */
export function deepLinkForEvent(
  eventKey: string,
  mode: LinkMode,
  params: LinkParams = {},
): string {
  const buyer = mode === 'buyer' || mode === 'account';

  switch (eventKey) {
    // Events 1–3: plan page
    case 'admin.reset_usage':
    case 'admin.grant_plan':
    case 'admin.revoke_plan':
    case 'plan.expiring':
    case 'purchase.confirmed':
      return buyer
        ? (resolveLink('plan', params) ?? '/app/plan/')
        : (resolveLink('vendor_plan', params) ?? '/vendor/plan/');

    // Events 4–5: credits page
    case 'admin.grant_credits':
    case 'admin.revoke_credits':
    case 'credits.low':
    case 'credits.empty':
      return buyer
        ? (resolveLink('credits', params) ?? '/app/credits/')
        : (resolveLink('vendor_credits', params) ?? '/vendor/credits/');

    // Event 6: help / account
    case 'admin.suspend_user':
    case 'admin.unsuspend_user':
      return buyer ? '/app/help/' : '/app/help/';

    // Event 7: vendor profile
    case 'vendor.approved':
      return resolveLink('vendor_home', params) ?? '/vendor/';
    case 'vendor.needs_info':
    case 'vendor.rejected':
      return resolveLink('vendor_profile', params) ?? '/vendor/profile/';

    // Events 8–10: payment / receipt
    case 'payment.received':
    case 'refund.issued':
      return params.id
        ? (resolveLink('invoice_detail', params) ?? '/app/invoices/')
        : '/app/invoices/';
    case 'payment.failed':
      return params.txRef
        ? (resolveLink('payment_return', params) ?? '/app/plan/')
        : '/app/plan/';

    // Event 11: plan expiry (uses plan case above, already covered)

    // Event 14: new booking (vendor)
    case 'booking.paid.vendor':
      return resolveLink('vendor_booking_detail', params) ?? '/vendor/bookings/';

    // Event 15: job complete (vendor)
    case 'job.complete.vendor':
      return resolveLink('vendor_earnings', params) ?? '/vendor/earnings/';

    // Events 16–17: payout
    case 'payout.processing':
    case 'payout.paid':
    case 'payout.failed':
      return resolveLink('vendor_earnings', params) ?? '/vendor/earnings/';

    // Event 18: payout held
    case 'payout.held':
      return buyer
        ? (resolveLink('booking_detail', params) ?? '/app/bookings/')
        : (resolveLink('vendor_booking_detail', params) ?? '/vendor/bookings/');

    // Event 19: bank account
    case 'bank.verified':
    case 'bank.name_mismatch':
      return resolveLink('vendor_bank', params) ?? '/vendor/profile/';

    default:
      return buyer ? '/app/' : '/vendor/';
  }
}

/** Infer mode from a notification path. */
export function modeFromLink(url: string): 'buyer' | 'vendor' {
  return url.startsWith('/vendor/') ? 'vendor' : 'buyer';
}
