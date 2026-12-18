/**
 * The ONE place the staged-payment wording lives, and the ONE value that decides whether it shows.
 *
 * STAGED_STRATEGIES_ENABLED is the build-time copy switch for staged payouts. It is off today, so every surface (landing page,
 * pay card, auth slides, email footers, Supabase email templates) shows the neutral line. Flipping it to true brings the
 * staged wording back everywhere. scripts/copy-lint.mjs reads this same value: with it off, the staged wording anywhere else
 * in user-facing source fails the lint; with it on, the lint allows it.
 *
 * This is a copy switch, not the money switch. The runtime payment flags (strategyEnabled in the payments console, ESCROW_*)
 * stay separate and must be live before this is turned on. See docs for the day-of steps.
 *
 * Copy is mirrored into packages/emails and the Edge shared folder by `pnpm emails:sync-edge`. Do not edit those copies.
 */
export const STAGED_STRATEGIES_ENABLED = false;

/** Neutral wording shown while staged payouts are off. */
const NEUTRAL = {
  footerTagline: 'Lagos Nigeria · Verified vendors · Pay on AskAlert',
  heroChip: 'Lagos · Verified vendors · Pay on AskAlert',
  trustTitle: 'Paid on AskAlert',
  trustBody: 'Pay on AskAlert so what was agreed and what was paid is on record.',
  payCardLine: 'Paid on AskAlert.',
  payBadge: 'Paid on AskAlert',
  freeAnswer: 'Yes for buyers to ask. Vendors can join free. Any fees show before you pay.',
  storySlideBody: 'Your money, your rules — paid on AskAlert.',
  storySlideAlt: 'Booking confirmed and paid on AskAlert',
  adminSlideBody: 'Keep Lagos quality high with clear checks on every vendor.',
} as const;

/** Staged wording, used only while STAGED_STRATEGIES_ENABLED is true. */
const STAGED = {
  footerTagline: 'Lagos Nigeria · Verified vendors · Pay in stages',
  heroChip: 'Lagos · Verified vendors · Pay in stages',
  trustTitle: 'Pay in stages',
  trustBody: 'You choose how much is paid to the vendor now, and how much is paid after you confirm the job.',
  payCardLine: 'Paid on AskAlert, in stages.',
  payBadge: 'Pay in stages',
  freeAnswer: 'Yes for buyers to ask. Vendors can join free. If a booking is paid in stages, clear fees show before you pay.',
  storySlideBody: 'Your money, your rules — pay in stages.',
  storySlideAlt: 'Booking confirmed with staged payment',
  adminSlideBody: 'Keep Lagos quality high with clear checks and staged payments.',
} as const;

export const STAGED_COPY: typeof NEUTRAL | typeof STAGED = STAGED_STRATEGIES_ENABLED ? STAGED : NEUTRAL;
