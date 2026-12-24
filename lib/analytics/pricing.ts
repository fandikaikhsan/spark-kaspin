// POS subtotal is after item-level discounts and before receipt-level discount/tax.
// Older imports lack discount metadata. The payable total still identifies a fully
// discounted sale; never replace a legitimate zero with the subtotal.
export function netSales(subtotal: number, grandTotal: number, discountAmount?: number | null): number {
  return discountAmount == null ? Math.min(subtotal, grandTotal) : subtotal - discountAmount;
}

export function receiptDiscount(subtotal: number, grandTotal: number, discountAmount?: number | null): number {
  return discountAmount == null ? Math.max(0, subtotal - grandTotal) : Math.max(0, discountAmount);
}
