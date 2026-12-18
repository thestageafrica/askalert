/** Naira total from kobo. Integers only, never floats in storage. */
export function formatMoneyMinor(amountMinor: number, currency = 'NGN'): string {
  const major = Math.round(amountMinor) / 100;
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(major);
  } catch {
    return `${currency} ${Math.round(major)}`;
  }
}
