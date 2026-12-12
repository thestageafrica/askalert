/**
 * Browser-safe surface for Next.js client components and static export.
 * Do not re-export modules that import node:crypto or other Node builtins.
 */

export {
  createMoney,
  formatNaira,
  formatNairaInput,
  koboToNairaMajor,
  nairaToKobo,
  parseNairaInput,
  type Money,
} from './money';

export {
  INSPECTION_CREDIT_COPY,
  computeInspectionSplit,
  createInspectionBooking,
  creditStillValid,
  nextWarrantyRemedy,
  settleBuyerNoShow,
  settleVendorNoShow,
  transitionInspection,
  type InspectionBooking,
  type InspectionEvent,
  type InspectionSplit,
  type TransitionResult,
} from './inspection';

export {
  computeEscrowSplit,
  computeEscrowSplitInputSchema,
  escrowBoundsSchema,
  feeBearerSchema,
  type ComputeEscrowSplitInput,
  type EscrowBounds,
  type EscrowSplitResult,
  type FeeBearer,
} from './compute-escrow-split';

export {
  COMING_SOON_COPY,
  SANDBOX_BANNER,
  canUseEscrowWording,
  escrowPartnerDetailsSchema,
  escrowRuntimeConfigSchema,
  loadEscrowRuntimeConfig,
  partnerDetailsComplete,
  partnerFeeModelSchema,
  type EscrowPartnerDetails,
  type EscrowRuntimeConfig,
  type PartnerFeeModel,
} from './escrow/config';

export { presentCheckoutEscrow, type CheckoutEscrowPresentation } from './escrow/copy';

export {
  DEFAULT_ESCROW_ROUTER_CONFIG,
  escrowProviderModeSchema,
  escrowProviderRegistrationSchema,
  type EscrowProviderMode,
  type EscrowProviderRegistration,
  type EscrowRouterConfig,
} from './escrow/router-config';

export { adminLedgerHoldWarning } from './escrow/warnings';

export {
  buildDirectSplitCheckout,
  buildDirectSplitCheckoutInputSchema,
  type BuildDirectSplitCheckoutInput,
  type DirectSplitCheckoutResult,
} from './direct/build-direct-split-checkout';

export {
  getPurposeConfig,
  PURPOSE_REGISTRY,
  type PaymentAudience,
  type PurposeConfig,
} from './purpose-registry';

export { findBanks, nameMatch, bankSearchText, normalizeName } from './bank-match';
export type { BankListItem, NameMatchResult } from './bank-match';
