/** Naira total from kobo. Integers only, never floats in storage. */
export function formatMoneyMinor(amountMinor: number, currency = 'NGN'): string {
  const minor = Math.round(amountMinor);
  const major = minor / 100;
  // Whole amounts read without decimals; an amount with kobo shows them, never rounded away.
  const digits = minor % 100 === 0 ? 0 : 2;
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(major);
  } catch {
    return `${currency} ${major.toFixed(digits)}`;
  }
}
