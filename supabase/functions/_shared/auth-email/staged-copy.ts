/**
 * The ONE place the staged-payment wording lives.
 *
 * Whether it shows is a runtime setting, not a constant: a super admin flips staged_wording_enabled in the admin app (it is
 * stored in the database, default off) and nothing is rebuilt or redeployed. Every surface asks stagedCopy(flag):
 *   - the web app renders NEUTRAL_COPY at build and first paint, reads the flag once after load (public_staged_wording_enabled),
 *     and swaps to the staged wording only when it is true; any failure keeps the neutral wording (see apps/web/src/lib/staged-wording.ts);
 *   - the Edge functions read the flag at send time (cached up to 60 seconds) and pass it to renderEmail and the footers;
 *   - the four Supabase dashboard auth templates cannot read it and stay neutral for good.
 *
 * scripts/copy-lint.mjs allows the staged, escrow, hold and protected wording in THIS file's dictionary only; anywhere else it
 * fails the lint, whatever the flag says.
 *
 * This is a copy switch, not the money switch. The payment switches (payment_provider_settings, the ESCROW_* secrets) stay
 * separate and must be live before the wording is turned on.
 *
 * Copy is mirrored into packages/emails and the Edge shared folder by `pnpm emails:sync-edge`. Do not edit those copies.
 */
/** Neutral wording: the default, and what every surface shows until the flag is read as true. */
export const NEUTRAL_COPY = {
  footerTagline: 'Lagos, Nigeria · Verified vendors · Pay on AskAlert',
  heroChip: 'Lagos · Verified vendors · Pay on AskAlert',
  trustTitle: 'Paid on AskAlert',
  trustBody: 'Pay on AskAlert so what was agreed and what was paid is on record.',
  payCardLine: 'Paid on AskAlert.',
  payBadge: 'Paid on AskAlert',
  freeAnswer: 'Yes for buyers to ask. Vendors can join free. Any fees show before you pay.',
  storySlideBody: 'Your money, your rules — paid on AskAlert.',
  storySlideAlt: 'Booking confirmed and paid on AskAlert',
  adminSlideBody: 'Keep Lagos quality high with clear checks on every vendor.',
  heroFloatBadge: 'Paid on AskAlert',
  controlHeadline: 'You stay in control.',
  controlBody: 'Compare offers and choose when you are ready to book.',
  controlAlt: 'Buyer reviewing offers',
  heroSubline: 'Describe the job once. Verified vendors reply, you compare offers side by side, and you pick the one you like.',
} as const;

/** Staged wording, used only when the flag is true. */
const STAGED_DICTIONARY = {
  footerTagline: 'Lagos, Nigeria · Verified vendors · Pay in stages',
  heroChip: 'Lagos · Verified vendors · Pay in stages',
  trustTitle: 'Pay in stages',
  trustBody: 'You choose how much is paid to the vendor now, and how much is paid after you confirm the job.',
  payCardLine: 'Paid on AskAlert, in stages.',
  payBadge: 'Pay in stages',
  freeAnswer: 'Yes for buyers to ask. Vendors can join free. If a booking is paid in stages, clear fees show before you pay.',
  storySlideBody: 'Your money, your rules — pay in stages.',
  storySlideAlt: 'Booking confirmed with staged payment',
  adminSlideBody: 'Keep Lagos quality high with clear checks and staged payments.',
  heroFloatBadge: 'Hold 40% until you confirm',
  controlHeadline: 'You decide payout timing.',
  controlBody: 'Release more to vendors you trust. Hold more back until you confirm the job.',
  controlAlt: 'Buyer reviewing offers and payout timing',
  heroSubline: 'Describe the job once. Verified vendors reply, you compare offers side by side, and you decide when the vendor is paid in full.',
} as const;


export type StagedCopy = { [K in keyof typeof NEUTRAL_COPY]: string };

/** The wording for the current flag. Anything that is not exactly true gets the neutral wording. */
export function stagedCopy(enabled: boolean | null | undefined): StagedCopy {
  return enabled === true ? STAGED_DICTIONARY : NEUTRAL_COPY;
}

/**
 * Paying in two parts (feature_switches.staged_payout, off by default). The buyer chooses it before the invoice. Shown only
 * where the server offers it, so nothing here needs the wording flag. Plain words: what is released, and when.
 */
export const TWO_PART_COPY = {
  switchLabel: 'Pay in two parts',
  agreeFirst: 'Agree the split with the vendor in the chat first.',
  sliderLabel: 'Percent released when the job starts',
  numberLabel: 'Percent',
  less: 'One percent less',
  more: 'One percent more',
  start: 'Released when the job starts',
  done: 'Released when the job is done',
  allAfter: 'The whole payment is released after the job is done, as normal. No extra fee.',
  allStart: 'The whole payment is released when the job starts. You keep nothing back until the job is done.',
  fee: 'Two-part payment fee',
  payOnce: 'You pay the full amount now. The two parts are what the vendor is paid, and when.',
  onInvoice: 'This is on your invoice. It cannot be changed after you pay.',
  vendorHeading: 'This job is paid in two parts',
  vendorAllStart: 'This job is paid when you start it',
  /** The line in the booking chat and in the vendor's notice. The database writes the same words (announce_split, migration 498). */
  chat: (startPct: number): string =>
    startPct === 100 ? 'Buyer chose to release 100% when the job starts' : `Buyer chose to release ${startPct}% when the job starts and ${100 - startPct}% when the job is done`,
} as const;

/** The parts of a booking that is already paid, also for bookings paid under an older plan with more parts. */
export const PAYOUT_PARTS_COPY = {
  heading: 'How the vendor gets paid',
  vendorTrigger: {
    start: 'After you start the job',
    buyer_ok: 'After you say it is ready and the buyer agrees',
    done: 'After the job is done',
    after_done: 'Some days after the job is done',
    staff: 'When AskAlert approves it',
  },
  buyerTrigger: {
    start: 'When the vendor starts the job',
    buyer_ok: 'When the vendor says it is ready and you agree',
    done: 'When you confirm the job is done',
    after_done: 'Some days after you confirm the job is done',
    staff: 'When AskAlert approves it',
  },
} as const;
export type PayoutTrigger = keyof typeof PAYOUT_PARTS_COPY.buyerTrigger;
