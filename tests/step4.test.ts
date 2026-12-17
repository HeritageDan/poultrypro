import { describe, it, expect } from 'vitest';
import * as f from '../src/lib/finance';
describe('sale validation', () => {
  const avail = { A: 100, B: 10 };
  const L = (batchId: string, birds: number, unitPrice = 4000) => ({ batchId, birds, unitPrice });
  it('accepts a valid sale with partial payment', () => expect(f.validateSale([L('A', 50)], avail, 5000, 2000, 100_000)).toBeNull());
  it('blocks overselling, including across lines of one batch', () => {
    expect(f.validateSale([L('B', 11)], avail, 0, 0, 0)).toMatch(/Only 10/);
    expect(f.validateSale([L('A', 60), L('A', 50)], avail, 0, 0, 0)).toMatch(/Only 100/);
  });
  it('rejects bad numbers', () => {
    expect(f.validateSale([], avail, 0, 0, 0)).not.toBeNull(); expect(f.validateSale([L('A', 0)], avail, 0, 0, 0)).not.toBeNull();
    expect(f.validateSale([L('A', 1, -5)], avail, 0, 0, 0)).not.toBeNull(); expect(f.validateSale([L('A', 1)], avail, 5000, 0, 0)).toMatch(/discount/);
    expect(f.validateSale([L('A', 1)], avail, 0, 0, 4001)).toMatch(/paid/);
  });
  it('credit sale leaves the balance as a receivable, not revenue lost', () => {
    const s: f.Sale = { lines: [{ birds: 10, unitPrice: 4000 }], discount: 0, extraCharges: 0, paid: 0, status: 'active' };
    expect(f.revenueSummary([s])).toEqual({ recognized: 40_000, collected: 0, outstanding: 40_000 });
  });
});
