// Receipts printed before 2019 used this layout. Auditors compare them byte
// for byte, so this file keeps its own formatter on purpose.
function formatMoney(amount: number): string {
  return `USD ${amount.toFixed(2)}`;
}

export function legacyReceipt(amount: number): string {
  return `RECEIPT ${formatMoney(amount)}`;
}
