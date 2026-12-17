import { describe, it, expect } from 'vitest';
import { buildBatchReport, ReportInputs } from '../src/lib/finance';
import { buildReportPdf } from '../src/lib/reportPdf';
import { reportSections } from '../src/lib/reportRows';

const base: ReportInputs = { batch: { code: 'B-1', name: 'Test batch', chicks: 1000, startWeightG: 40 }, deaths: 40, culls: 10, netOther: 0, feedKg: 3300, ledgerFeedKg: 3300, latestWeightG: 2000,
  sold: 900, reserved: 0, soldWeightKg: 1800, weighedBirds: 900,
  directByCategory: { 'Chick purchases': 500_000, Vaccines: 50_000, Medication: 30_000, Labour: 150_000, Electricity: 70_000 },
  feedCost: 1_650_000, inventoryCost: 20_000, overhead: 100_000, depreciation: 30_000, recognizedRevenue: 3_150_000, collected: 2_900_000 };

describe('batch report', () => {
  const r = buildBatchReport(base);
  it('production performance', () => {
    expect(r.production.survivingBirds).toBe(950); expect(r.production.remaining).toBe(50); expect(r.production.mortalityPct).toBeCloseTo(4); expect(r.production.avgFinalWeightKg).toBeCloseTo(2);
    expect(r.production.fcr.kind).toBe('measured'); expect(r.production.fcr.value).toBeCloseTo(3300 / 1860, 3);
  });
  it('costs add up and profit definitions hold', () => {
    const f = r.financial; expect(f.directCosts).toBe(2_470_000); expect(f.totalCost).toBe(2_600_000); expect(f.vetMedCost).toBe(80_000); expect(f.otherOperating).toBe(70_000);
    expect(f.netProfit).toBe(550_000); expect(f.grossProfit).toBe(680_000); expect(f.netMarginPct).toBeCloseTo(17.46, 1); expect(f.roiPct).toBeCloseTo(21.15, 1);
    expect(f.breakEvenPrice).toBeCloseTo(2736.84, 1); expect(f.receivable).toBe(250_000); expect(f.collected).toBe(2_900_000);
  });
  it('flags provisional results and missing data', () => {
    expect(r.provisional).toBe(true); expect(r.warnings.join(' ')).toMatch(/50 surviving birds are not sold/); expect(r.warnings.join(' ')).toMatch(/not been collected/);
    const w = buildBatchReport({ ...base, feedCost: 0 }).warnings.join(' '); expect(w).toMatch(/feed cost is missing/);
    const e = buildBatchReport({ ...base, batch: { ...base.batch, startWeightG: null } }); expect(e.production.fcr.kind).toBe('estimated');
    const n = buildBatchReport({ ...base, feedKg: 0, ledgerFeedKg: 0 }); expect(n.production.fcr.kind).toBe('unavailable');
  });
  it('fully sold and collected batch is final', () => {
    const done = buildBatchReport({ ...base, sold: 950, soldWeightKg: 1900, weighedBirds: 950, recognizedRevenue: 3_325_000, collected: 3_325_000 });
    expect(done.provisional).toBe(false); expect(done.production.remaining).toBe(0); expect(done.financial.receivable).toBe(0); expect(done.financial.netProfit).toBe(725_000);
  });
  it('handles a batch with no sales without dividing by zero', () => {
    const z = buildBatchReport({ ...base, sold: 0, soldWeightKg: 0, weighedBirds: 0, recognizedRevenue: 0, collected: 0 });
    expect(z.financial.avgRevenuePerBird).toBeNull(); expect(z.financial.netProfit).toBe(-2_600_000); expect(z.financial.netMarginPct).toBe(0);
  });
  it('generates a PDF', () => {
    const doc = buildReportPdf(r, { farm: 'Test Farm', status: 'completed', generatedAt: '2026-12-16 10:00' });
    const bytes = new Uint8Array(doc.output('arraybuffer')); expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('%PDF'); expect(bytes.length).toBeGreaterThan(3000);
    expect(reportSections(r)).toHaveLength(3);
  });
});
