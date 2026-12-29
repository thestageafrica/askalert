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
  heroFloatBadge: 'Paid on AskAlert',
  controlHeadline: 'You stay in control.',
  controlBody: 'Compare offers and choose when you are ready to book.',
  controlAlt: 'Buyer reviewing offers',
} as const;

/** Staged wording, used only when the flag is true. */
const STAGED_DICTIONARY = {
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
  heroFloatBadge: 'Hold 40% until you confirm',
  controlHeadline: 'You decide payout timing.',
  controlBody: 'Release more to vendors you trust. Hold more back until you confirm the job.',
  controlAlt: 'Buyer reviewing offers and payout timing',
} as const;


export type StagedCopy = { [K in keyof typeof NEUTRAL_COPY]: string };

/** The wording for the current flag. Anything that is not exactly true gets the neutral wording. */
export function stagedCopy(enabled: boolean | null | undefined): StagedCopy {
  return enabled === true ? STAGED_DICTIONARY : NEUTRAL_COPY;
}

/**
 * Paying the vendor in parts (feature_switches.staged_payout, off by default). Shown only where the server sends a plan or
 * parts, so nothing here needs the wording flag. Neutral words: what is paid, when, and who decides.
 */
export const PAYOUT_PARTS_COPY = {
  heading: 'How the vendor gets paid',
  buyerIntro: 'You pay once, now. AskAlert then pays the vendor in parts as the work moves on.',
  buyerConfirm: 'I have read how the vendor gets paid',
  buyerLocked: 'This plan is on your invoice. It cannot be changed after you pay.',
  vendorHeading: 'How you would be paid',
  vendorIntro: 'If the buyer accepts, you are paid in these parts. Each part is a bank transfer with its own fee.',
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
