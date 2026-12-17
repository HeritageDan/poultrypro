import { describe, it, expect } from 'vitest';
import * as f from '../src/lib/finance';
describe('feed', () => {
  it('weighted average cost, stock and cost', () => {
    const avg = f.avgCostPerKg([{ kg: 1000, price: 500_000 }, { kg: 500, price: 300_000 }]); expect(avg).toBeCloseTo(533.33, 1);
    expect(f.stockKg(1500, 1000, 20)).toBe(480); expect(f.isLowStock(480, 500)).toBe(true);
    expect(f.feedCost(1000, 20, 500)).toBe(510_000); expect(f.feedCost(10, 0, null)).toBeNull();
  });
  it('FCR measured vs estimated', () => {
    const g = f.weightGainKg(950, 1800, 1000, 40); expect(g.gainKg).toBeCloseTo(1670); expect(g.complete).toBe(true);
    expect(f.fcr(3000, g.gainKg, g.complete).kind).toBe('measured');
    const e = f.weightGainKg(950, 1800, 1000, null); expect(e.complete).toBe(false); expect(f.fcr(3000, e.gainKg, e.complete).kind).toBe('estimated');
    expect(f.weightGainKg(950, null, 1000, 40).gainKg).toBe(0);
  });
});
describe('recurrence', () => {
  it('monthly clamps month end', () => expect(f.occurrences('2026-01-31', 'monthly', '2026-04-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']));
  it('weekly', () => expect(f.occurrences('2026-12-01', 'weekly', '2026-12-16')).toEqual(['2026-12-01', '2026-12-08', '2026-12-15']));
});
