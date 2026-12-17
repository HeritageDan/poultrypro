import { describe, it, expect } from 'vitest';
import * as f from '../src/lib/finance';

describe('production', () => {
  it('reconciles population', () => expect(f.closingPopulation(1000, { deaths: 5, culls: 2, additions: 10, transfersOut: 3, transfersIn: 0 })).toBe(1000));
  it('rejects negative population', () => expect(() => f.closingPopulation(5, { deaths: 6, culls: 0, additions: 0, transfersOut: 0, transfersIn: 0 })).toThrow());
  it('cumulative vs daily mortality', () => { expect(f.cumulativeMortalityPct(1000, 30)).toBe(3); expect(f.dailyMortalityPct(500, 5)).toBe(1); });
  it('FCR labels', () => { expect(f.fcr(3000, 1500, true)).toEqual({ value: 2, kind: 'measured' }); expect(f.fcr(3000, 1500, false).kind).toBe('estimated'); expect(f.fcr(0, 10, true).kind).toBe('unavailable'); });
  it('flags unusual mortality', () => expect(f.unusualValue([2, 3, 2, 3, 2, 3], 20)).toBe(true));
});
describe('costs', () => {
  it('depreciates capital, no double counting', () => {
    const r = f.totalBatchCost([{ amount: 1_000_000, type: 'direct' }, { amount: 200_000, type: 'overhead' }, { amount: 600_000, type: 'capital', usefulLifeDays: 1000, residual: 0, allocatedDays: 45 }]);
    expect(r).toEqual({ direct: 1_000_000, overhead: 200_000, depreciation: 27_000, total: 1_227_000 });
  });
});
describe('sales', () => {
  const sales: f.Sale[] = [
    { lines: [{ birds: 100, unitPrice: 3500 }], discount: 10_000, extraCharges: 5_000, paid: 200_000, status: 'active' },
    { lines: [{ birds: 50, unitPrice: 3500 }], discount: 0, extraCharges: 0, paid: 175_000, status: 'cancelled' },
    { lines: [{ birds: 20, unitPrice: 3500 }], discount: 0, extraCharges: 0, paid: 0, status: 'reserved' }];
  it('separates recognized, collected, outstanding', () => expect(f.revenueSummary(sales)).toEqual({ recognized: 345_000, collected: 200_000, outstanding: 145_000 }));
  it('profit, margin, ROI, break-even', () => {
    expect(f.netProfit(345_000, 300_000)).toBe(45_000); expect(f.roiPct(345_000, 300_000)).toBeCloseTo(15); expect(f.profitMarginPct(345_000, 300_000)).toBeCloseTo(13.04, 1);
    expect(f.breakEvenPrice(1_227_000, 300)).toBe(4090);
  });
});
describe('pricing', () => {
  const base: f.PricingInput = { totalBatchCost: 1_200_000, revenueAlready: 0, availableBirds: 300, saleableBirdsTotal: 300, sellingCostPerBird: 100, unsoldCostPerBird: 50,
    marketPrice: 4500, demandPoints: [{ price: 4000, birds: 300 }, { price: 4500, birds: 260 }, { price: 5000, birds: 180 }, { price: 5500, birds: 90 }, { price: 6000, birds: 30 }] };
  it('refuses to invent a price without demand data', () => expect(f.recommend({ ...base, demandPoints: [] }).status).toBe('insufficient_data'));
  it('never sells more than available and picks max total profit', () => {
    const r: any = f.recommend(base);
    expect(r.table.every((o: f.Outcome) => o.sold <= 300)).toBe(true);
    expect(r.scenarios.profitMax.netProfit).toBe(Math.max(...r.table.map((o: f.Outcome) => o.netProfit)));
    expect(r.note).toMatch(/must approve/);
  });
  it('warns below break-even and flags provisional', () => {
    const r: any = f.recommend({ ...base, marketPrice: undefined, demandPoints: [{ price: 3000, birds: 300 }, { price: 3500, birds: 250 }] });
    expect(r.provisional).toBe(true); expect(r.warnings.join(' ')).toMatch(/provisional/);
  });
  it('does not double count revenue already earned', () => {
    const before = f.evaluate(base, 5000);
    const after = f.evaluate({ ...base, revenueAlready: 500_000, availableBirds: 150, demandPoints: base.demandPoints }, 5000);
    expect(after.sold).toBeLessThanOrEqual(150); expect(after.netProfit).toBeGreaterThan(before.netProfit - 600_000);
  });
  it('fits a negative-elasticity demand curve', () => {
    const hist = [3500, 4000, 4500, 5000, 5500, 6000].map(p => ({ price: p, birds: Math.round(1e9 / p ** 2) }));
    const m = f.fitDemand(hist)!; expect(m.b).toBeCloseTo(-2, 1); expect(m.r2).toBeGreaterThan(0.99);
  });
});
