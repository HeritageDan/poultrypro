import { describe, it, expect } from 'vitest';
import * as f from '../src/lib/finance';

describe('demand inputs', () => {
  it('accepts a normal downward demand', () => expect(f.demandIssues([{ price: 4000, birds: 300 }, { price: 5000, birds: 200 }])).toBeNull());
  it('rejects bad data', () => {
    expect(f.demandIssues([{ price: 4000, birds: 300 }])).toMatch(/at least 2/);
    expect(f.demandIssues([{ price: 4000, birds: 100 }, { price: 5000, birds: 200 }])).toMatch(/go up/);
    expect(f.demandIssues([{ price: 4000, birds: 100 }, { price: 4000, birds: 90 }])).toMatch(/once/);
    expect(f.demandIssues([{ price: 4000, birds: 10.5 }, { price: 5000, birds: 5 }])).toMatch(/whole/);
  });
  it('groups history by week', () => {
    const w = f.weeklyDemandHistory([{ date: '2026-12-14', birds: 10, price: 4000 }, { date: '2026-12-16', birds: 30, price: 5000 }, { date: '2026-12-21', birds: 5, price: 4500 }]);
    expect(w).toHaveLength(2); expect(w[0].birds).toBe(40); expect(w[0].price).toBeCloseTo(4750);
  });
  it('estimates demand from history and returns points for review', () => {
    const hist = [3500, 4000, 4500, 5000, 5500, 6000].map(p => ({ price: p, birds: Math.round(1e9 / p ** 2) }));
    const fit = f.fitDemand(hist)!; const pts = f.demandFromFit(fit, [4000, 5000], 2);
    expect(pts[0].birds).toBeGreaterThan(pts[1].birds); expect(f.demandIssues(pts)).toBeNull();
    expect(f.fitDemand(hist.slice(0, 4))).toBeNull();
  });
});
describe('pricing priorities and safeguards', () => {
  const base: f.PricingInput = { totalBatchCost: 1_200_000, revenueAlready: 0, availableBirds: 300, saleableBirdsTotal: 300, sellingCostPerBird: 100, unsoldCostPerBird: 50, marketPrice: 4500,
    demandPoints: [{ price: 4000, birds: 300 }, { price: 4500, birds: 260 }, { price: 5000, birds: 180 }, { price: 5500, birds: 90 }, { price: 6000, birds: 30 }] };
  it('clearance priority recommends the fast-selling scenario', () => {
    const r: any = f.recommend({ ...base, priority: 'clearance' });
    expect(r.recommended.price).toBe(r.scenarios.competitive.price); expect(r.scenarios.competitive.sellThrough).toBeGreaterThanOrEqual(0.95);
  });
  it('profit priority never recommends less total profit than clearance', () => {
    const p: any = f.recommend(base), c: any = f.recommend({ ...base, priority: 'clearance' }); expect(p.recommended.netProfit).toBeGreaterThanOrEqual(c.recommended.netProfit);
  });
  it('warns when the whole batch cannot recover its cost', () => {
    const r: any = f.recommend({ ...base, totalBatchCost: 3_000_000 }); expect(r.warnings.join(' ')).toMatch(/below break-even|minimized/); expect(r.recommended.netProfit).toBeLessThan(0);
  });
  it('demand cut lowers profit (sensitivity)', () => {
    const r: any = f.recommend(base); expect(r.sensitivity.demandMinus20Profit).toBeLessThanOrEqual(r.scenarios.profitMax.netProfit);
  });
  it('after part of the batch is sold, only remaining birds are priced and earned revenue is kept', () => {
    const r: any = f.recommend({ ...base, availableBirds: 100, revenueAlready: 900_000, demandPoints: [{ price: 4000, birds: 100 }, { price: 5000, birds: 60 }] });
    expect(r.table.every((o: f.Outcome) => o.sold <= 100)).toBe(true); expect(r.remainingBreakEven).toBe(Math.round((1_200_000 - 900_000) / 100 + 100));
  });
});
