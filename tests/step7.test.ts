import { describe, it, expect } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import * as a from '../src/lib/analytics';
import { toCsv, toXlsxRows } from '../src/lib/exporters';

const batches: a.BatchRow[] = [
  { id: 'B1', code: 'B-1', name: 'One', status: 'completed', acquisition_date: '2026-10-01', chicks_purchased: 1000, start_avg_weight_g: 40 },
  { id: 'B2', code: 'B-2', name: 'Two', status: 'active', acquisition_date: '2026-11-15', chicks_purchased: 500, start_avg_weight_g: 40 }];
const d = (batch_id: string, record_date: string, opening: number, deaths: number, feed: number, w: number | null = null): a.DailyRow => ({ batch_id, record_date, shift: 'day', opening_population: opening, deaths, culls: 0, additions: 0, transfers_in: 0, transfers_out: 0, closing_population: opening - deaths, feed_kg: feed, avg_weight_g: w });
const raw: a.Raw = { batches,
  cost: [{ batch_id: 'B1', feed_cost: 600_000, inventory_cost: 0, overhead: 0, depreciation: 0, total_cost: 0 }, { batch_id: 'B2', feed_cost: 100_000, inventory_cost: 0, overhead: 0, depreciation: 0, total_cost: 0 }],
  balance: [{ batch_id: 'B1', status: 'completed', alive_unsold: 0, available: 0 }, { batch_id: 'B2', status: 'active', alive_unsold: 480, available: 380 }],
  daily: [d('B1', '2026-10-02', 1000, 10, 50), d('B1', '2026-10-09', 990, 5, 100, 200), d('B1', '2026-11-20', 985, 0, 200, 2000), d('B2', '2026-11-16', 500, 20, 40, 60)],
  expenses: [{ batch_id: 'B1', expense_date: '2026-10-01', category: 'Chick purchases', cost_type: 'direct', total_amount: 500_000 }, { batch_id: 'B1', expense_date: '2026-10-20', category: 'Labour', cost_type: 'direct', total_amount: 100_000 },
    { batch_id: 'B2', expense_date: '2026-11-15', category: 'Chick purchases', cost_type: 'direct', total_amount: 250_000 }, { batch_id: null, expense_date: '2026-10-01', category: 'Housing and equipment', cost_type: 'capital', total_amount: 900_000 }],
  feedPurchases: [{ feed_type_id: 'F', quantity_kg: 1000, total_price: 500_000 }], feedCons: [{ batch_id: 'B1', feed_type_id: 'F', consumed_on: '2026-10-09', quantity_kg: 100, wasted_kg: 0 }], invMoves: [],
  saleItems: [{ sale_id: 'S1', batch_id: 'B1', birds: 100, avg_weight_kg: 2, unit_price: 4000 }, { sale_id: 'S1', batch_id: 'B2', birds: 50, avg_weight_kg: null, unit_price: 4000 }, { sale_id: 'S2', batch_id: 'B1', birds: 800, avg_weight_kg: 2, unit_price: 3500 },
    { sale_id: 'S3', batch_id: 'B2', birds: 30, avg_weight_kg: null, unit_price: 4000 }],
  sales: [{ sale_id: 'S1', customer_id: 'C1', sale_date: '2026-11-20', status: 'active', gross: 600_000, total: 630_000, paid: 300_000, outstanding: 330_000, birds: 150, receipt_no: 1 },
    { sale_id: 'S2', customer_id: null, sale_date: '2026-11-25', status: 'active', gross: 2_800_000, total: 2_800_000, paid: 2_800_000, outstanding: 0, birds: 800, receipt_no: 2 },
    { sale_id: 'S3', customer_id: 'C1', sale_date: '2026-12-01', status: 'reserved', gross: 120_000, total: 120_000, paid: 0, outstanding: 120_000, birds: 30, receipt_no: 3 }],
  payments: [{ sale_id: 'S1', paid_on: '2026-11-20', amount: 300_000 }, { sale_id: 'S2', paid_on: '2026-11-25', amount: 2_800_000 }], customers: [{ id: 'C1', name: 'Mama Rose' }],
  scenarios: [{ batch_id: 'B2', created_at: '2026-12-10T10:00:00Z', approved_price: 4200, results: { recommended: { price: 4200 }, breakEven: 3600, confidence: 'low' } }] };
const all = { batchId: '', from: '', to: '' };

describe('shared batch facts', () => {
  const i1 = a.reportInputsFor(raw, batches[0]), i2 = a.reportInputsFor(raw, batches[1]);
  it('shares multi-batch sale amounts in proportion to each batch', () => {
    expect(i1.sold).toBe(900); expect(i1.recognizedRevenue).toBeCloseTo(420_000 + 2_800_000); expect(i1.collected).toBeCloseTo(200_000 + 2_800_000);
    expect(i2.sold).toBe(50); expect(i2.recognizedRevenue).toBeCloseTo(210_000); expect(i2.reserved).toBe(30);
  });
  it('totals reconcile across batches', () => { const sum = i1.recognizedRevenue + i2.recognizedRevenue; expect(sum).toBeCloseTo(630_000 + 2_800_000); });
  it('direct costs and weights', () => { expect(i1.directByCategory).toEqual({ 'Chick purchases': 500_000, Labour: 100_000 }); expect(i1.latestWeightG).toBe(2000); expect(i1.soldWeightKg).toBe(1800); });
  it('kpis add up', () => { const m = a.batchMetrics(raw), k = a.kpis(m, raw); expect(k.chicks).toBe(1500); expect(k.activeBatches).toBe(1); expect(k.liveBirds).toBe(480); expect(k.mortalityPct).toBeCloseTo((35 / 1500) * 100, 4); expect(k.net).toBe(k.revenue - k.cost); });
});
describe('filters and series', () => {
  it('date range applies to series, batch filter to everything', () => {
    expect(a.mortalitySeries(raw, { ...all, from: '2026-11-01' })).toHaveLength(2); expect(a.mortalitySeries(raw, { ...all, batchId: 'B2' })).toEqual([{ date: '2026-11-16', mortality: 4 }]);
    expect(a.feedSeries(raw, { ...all, batchId: 'B1' }).map(x => x.feedKg)).toEqual([50, 100, 200]);
  });
  it('revenue and cost by week; capital excluded from costs', () => {
    const rc = a.revenueCostSeries(raw, { ...all, batchId: 'B1' }); expect(rc.reduce((x, y) => x + y.revenue, 0)).toBe(3_220_000); expect(a.costEvents(raw, all).some(c => c.amount === 900_000)).toBe(false);
  });
  it('monthly financial report', () => { const t = a.monthlyFinancial(raw, all); expect(t.rows[0][0]).toBe('2026-11'); expect(t.rows[0][1]).toBe(3_430_000); expect(t.rows[0][2]).toBe(3_100_000); });
});
describe('reports', () => {
  it('builds each table without errors', () => {
    const m = a.batchMetrics(raw); for (const t of [a.dailyReport(raw, all), a.weeklyReport(raw, all), a.feedEfficiency(m), a.mortalityAnalysis(raw, m), a.salesPerformance(m, raw), a.customerPerformance(raw, all), a.priceOptimizationReport(raw, all), a.comparisonTable(m), a.costStructureTable(m)]) {
      expect(t.rows.every(r => r.length === t.cols.length)).toBe(true); }
    expect(a.customerPerformance(raw, all).rows[0][0]).toBe('Walk-in customers'); expect(a.priceOptimizationReport(raw, all).rows[0][5]).toBe(4200);
  });
  it('mortality analysis finds first-week deaths', () => { const m = a.batchMetrics(raw); expect(a.mortalityAnalysis(raw, m).rows[0][5]).toBe(10); });
  it('comparison highlights best and worst', () => { const ins = a.comparisonInsights(a.batchMetrics(raw)); expect(ins.join(' ')).toMatch(/Most profitable: B-1/); expect(ins.join(' ')).toMatch(/Least profitable: B-2/); });
});
describe('exports', () => {
  const t: a.Table = { title: 'Test', cols: [{ label: 'Name', kind: 'text' }, { label: 'Amount', kind: 'money' }], rows: [['=HYPERLINK("x")', 1500], ['Ngozi, "Mama"', null]] };
  it('csv escapes and blocks formula injection', () => { const c = toCsv(t); expect(c.startsWith('\uFEFF')).toBe(true); expect(c).toContain("'=HYPERLINK"); expect(c).toContain('"Ngozi, ""Mama"""'); });
  it('xlsx is a valid zip', async () => { const buf = await (writeXlsxFile as any)(toXlsxRows(t)).toBuffer(); expect(String.fromCharCode(buf[0], buf[1])).toBe('PK'); });
});
