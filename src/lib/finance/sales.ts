export interface SaleLine { birds: number; unitPrice: number }
export interface Sale { lines: SaleLine[]; discount: number; extraCharges: number; paid: number; status: 'reserved' | 'active' | 'cancelled' }

export const saleTotal = (s: Sale) => s.lines.reduce((a, l) => a + l.birds * l.unitPrice, 0) - s.discount + s.extraCharges;
/** Revenue is recognized only for active sales; cash collected is tracked separately. */
export function revenueSummary(sales: Sale[]) {
  const active = sales.filter(s => s.status === 'active');
  const recognized = active.reduce((a, s) => a + saleTotal(s), 0);
  const collected = active.reduce((a, s) => a + s.paid, 0);
  return { recognized, collected, outstanding: recognized - collected };
}
export const netProfit = (revenue: number, cost: number) => revenue - cost;
export const profitMarginPct = (revenue: number, cost: number) => revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0;
export const roiPct = (revenue: number, cost: number) => cost > 0 ? ((revenue - cost) / cost) * 100 : 0;
export const breakEvenPrice = (totalCost: number, saleableBirds: number) => {
  if (saleableBirds <= 0) throw new Error('No saleable birds');
  return totalCost / saleableBirds;
};

export interface NewLine { batchId: string; birds: number; unitPrice: number }
/** Returns an error message, or null when the sale can be saved. */
export function validateSale(lines: NewLine[], available: Record<string, number>, discount: number, extra: number, paid: number): string | null {
  if (lines.length === 0) return 'Add at least one line.';
  const perBatch: Record<string, number> = {};
  for (const l of lines) {
    if (!l.batchId) return 'Choose a batch for every line.';
    if (!Number.isInteger(l.birds) || l.birds < 1) return 'Birds must be a whole number of at least 1.';
    if (!Number.isInteger(l.unitPrice) || l.unitPrice < 0) return 'Enter the price per bird in whole FCFA.';
    perBatch[l.batchId] = (perBatch[l.batchId] ?? 0) + l.birds;
  }
  for (const [b, n] of Object.entries(perBatch)) if (n > (available[b] ?? 0)) return `Only ${available[b] ?? 0} birds are available in this batch, but ${n} were entered.`;
  const gross = lines.reduce((a, l) => a + l.birds * l.unitPrice, 0);
  if (discount < 0 || extra < 0 || paid < 0) return 'Discount, charges and payment cannot be negative.';
  if (discount > gross) return 'The discount is larger than the sale amount.';
  if (paid > gross - discount + extra) return 'The amount paid is larger than the sale total.';
  return null;
}
