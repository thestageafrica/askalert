/** Admin-only warning when ledger_hold is considered. Browser-safe (no Node APIs). */
export function adminLedgerHoldWarning(): string {
  return (
    'WARNING: ledger_hold collects payment through Flutterwave and pays vendors later via transfers. ' +
    'Holding customer funds for third parties may be regulated. Enable only with written Flutterwave confirmation ' +
    'and a Nigerian fintech legal opinion. User-facing wording must be lawyer-approved.'
  );
}
