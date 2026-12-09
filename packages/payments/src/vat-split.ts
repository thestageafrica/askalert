/** Round half-up: same rule as the SQL floor(x + 0.5). */
function roundHalfUp(x: number): number {
  return Math.floor(x + 0.5);
}

export interface VatSplitResult {
  netMinor: number;
  vatMinor: number;
  grossMinor: number;
}

/**
 * Compute VAT split from a listed price.
 *
 * Inclusive (prices_include_vat = true):
 *   grossMinor is the listed price (what the buyer pays).
 *   vatMinor   = gross - floor(gross / (1 + rate) + 0.5)
 *   netMinor   = gross - vatMinor
 *
 * Exclusive (prices_include_vat = false):
 *   netMinor   = listedMinor (what the buyer sees as the price)
 *   vatMinor   = roundHalfUp(net * rate / 100)
 *   grossMinor = net + vatMinor  (what FLW actually charges)
 *
 * When vatEnabled is false, vatMinor = 0 and gross = net = listedMinor.
 */
export function computeVatSplit(
  listedMinor: number,
  vatPct: number,
  options: { inclusive: boolean; vatEnabled: boolean }
): VatSplitResult {
  if (!Number.isInteger(listedMinor) || listedMinor < 0) {
    throw new RangeError(`listedMinor must be a non-negative integer, got ${listedMinor}`);
  }
  if (!options.vatEnabled || vatPct <= 0) {
    return { netMinor: listedMinor, vatMinor: 0, grossMinor: listedMinor };
  }

  if (options.inclusive) {
    const netMinor = roundHalfUp(listedMinor / (1 + vatPct / 100));
    const vatMinor = listedMinor - netMinor;
    return { netMinor, vatMinor, grossMinor: listedMinor };
  } else {
    const vatMinor = roundHalfUp((listedMinor * vatPct) / 100);
    return { netMinor: listedMinor, vatMinor, grossMinor: listedMinor + vatMinor };
  }
}

export interface StagedFeeInput {
  heldPortionMinor: number;
  stageFeeePct: number;
  stageFeeMinMinor: number | null;
  stageFeeMaxMinor: number | null;
  vatEnabled: boolean;
  vatPct: number;
}

export interface StagedFeeResult {
  feeMinor: number;
  vatMinor: number;
  totalMinor: number;
  clamped: boolean;
}

/** Compute the staged payment fee from the held portion. */
export function computeStagedFee(input: StagedFeeInput): StagedFeeResult {
  const { heldPortionMinor, stageFeeePct, stageFeeMinMinor, stageFeeMaxMinor, vatEnabled, vatPct } = input;

  if (!Number.isInteger(heldPortionMinor) || heldPortionMinor < 0) {
    throw new RangeError(`heldPortionMinor must be a non-negative integer, got ${heldPortionMinor}`);
  }

  if (stageFeeePct <= 0) {
    return { feeMinor: 0, vatMinor: 0, totalMinor: 0, clamped: false };
  }

  const rawFee = roundHalfUp((heldPortionMinor * stageFeeePct) / 100);
  let fee = rawFee;
  let clamped = false;

  if (stageFeeMinMinor !== null && fee < stageFeeMinMinor) {
    fee = stageFeeMinMinor;
    clamped = true;
  }
  if (stageFeeMaxMinor !== null && fee > stageFeeMaxMinor) {
    fee = stageFeeMaxMinor;
    clamped = true;
  }

  const vatMinor = vatEnabled ? roundHalfUp((fee * vatPct) / 100) : 0;
  return { feeMinor: fee, vatMinor, totalMinor: fee + vatMinor, clamped };
}
