import { fcr, Fcr } from './production';

export interface ReportInputs {
  batch: { code: string; name: string; chicks: number; startWeightG: number | null };
  deaths: number; culls: number; netOther: number; feedKg: number; ledgerFeedKg: number; latestWeightG: number | null;
  sold: number; reserved: number; soldWeightKg: number; weighedBirds: number;
  directByCategory: Record<string, number>; feedCost: number; inventoryCost: number; overhead: number; depreciation: number;
  recognizedRevenue: number; collected: number;
}
const VET = ['Vaccines', 'Medication', 'Veterinary services', 'Vitamins and supplements'];
const sumOf = (m: Record<string, number>, keys: string[]) => keys.reduce((a, k) => a + (m[k] ?? 0), 0);

export function buildBatchReport(i: ReportInputs) {
  const chicks = i.batch.chicks, survivors = chicks - i.deaths - i.culls + i.netOther, remaining = Math.max(0, survivors - i.sold);
  const startKg = i.batch.startWeightG === null ? null : i.batch.startWeightG / 1000, latestKg = i.latestWeightG === null ? null : i.latestWeightG / 1000;
  const weighedAvg = i.weighedBirds > 0 ? i.soldWeightKg / i.weighedBirds : null;
  const avgFinal = weighedAvg ?? latestKg; const weightSource: 'sales records' | 'last weigh-in' | null = weighedAvg !== null ? 'sales records' : latestKg !== null ? 'last weigh-in' : null;
  const unweighted = Math.max(0, i.sold - i.weighedBirds), refRem = latestKg ?? weighedAvg, refUnw = weighedAvg ?? latestKg;
  const missingRef = (remaining > 0 && refRem === null) || (unweighted > 0 && refUnw === null);
  const finalKg = missingRef ? null : i.soldWeightKg + unweighted * (refUnw ?? 0) + remaining * (refRem ?? 0);
  const complete = startKg !== null && unweighted === 0 && (remaining === 0 || latestKg !== null);
  const gain = finalKg === null ? 0 : finalKg - chicks * (startKg ?? 0);
  const fcrV: Fcr = finalKg === null ? { value: null, kind: 'unavailable' } : fcr(i.feedKg, gain, complete);

  const d = i.directByCategory;
  const chickCost = d['Chick purchases'] ?? 0, vetMed = sumOf(d, VET), labour = d['Labour'] ?? 0;
  const directExp = Object.values(d).reduce((a, v) => a + v, 0), otherOperating = directExp - chickCost - vetMed - labour;
  const direct = directExp + i.feedCost + i.inventoryCost, totalCost = direct + i.overhead + i.depreciation;
  const revenue = Math.round(i.recognizedRevenue), collected = Math.round(i.collected);
  const net = revenue - totalCost;

  const warnings: string[] = [];
  if (remaining > 0) warnings.push(`${remaining} surviving birds are not sold yet. Revenue and profit cover only the birds sold, so they are provisional.`);
  if (i.reserved > 0) warnings.push(`${i.reserved} birds are reserved for orders that are not confirmed. They are not counted as sold.`);
  if (revenue - collected > 0) warnings.push(`${Math.round(revenue - collected).toLocaleString('en-US')} FCFA of recognized revenue has not been collected yet.`);
  if (i.feedKg > 0 && i.feedCost === 0) warnings.push('Feed was used but no feed purchase price is recorded, so feed cost is missing and profit is overstated.');
  if (i.feedKg > 0 && Math.abs(i.feedKg - i.ledgerFeedKg) / i.feedKg > 0.02) warnings.push('Daily feed totals differ from the feed ledger. Choose the feed type on daily entries so feed cost is complete.');
  if (fcrV.kind === 'estimated') warnings.push('FCR is an estimate: day-old weight, weights of birds sold, or a recent weigh-in is missing.');
  if (fcrV.kind === 'unavailable') warnings.push('FCR cannot be calculated: record feed and bird weights.');
  if (survivors - i.sold < 0) warnings.push('More birds were sold than the survivors recorded. Check daily records.');

  return {
    batch: i.batch,
    production: { initialChicks: chicks, deaths: i.deaths, culls: i.culls, mortalityPct: chicks > 0 ? (i.deaths / chicks) * 100 : 0, survivingBirds: survivors, sold: i.sold, remaining, reserved: i.reserved,
      avgFinalWeightKg: avgFinal, weightSource, liveWeightSoldKg: i.soldWeightKg, weightCoverage: i.sold > 0 ? i.weighedBirds / i.sold : 0, feedKg: i.feedKg, feedPerSurvivingBirdKg: survivors > 0 ? i.feedKg / survivors : 0, fcr: fcrV },
    financial: { chickCost, feedCost: i.feedCost, vetMedCost: vetMed, inventoryCost: i.inventoryCost, labourCost: labour, otherOperating, directCosts: direct, overhead: i.overhead, depreciation: i.depreciation, totalCost,
      revenue, collected, receivable: revenue - collected, grossProfit: revenue - direct, netProfit: net, netMarginPct: revenue > 0 ? (net / revenue) * 100 : 0, roiPct: totalCost > 0 ? (net / totalCost) * 100 : 0,
      breakEvenPrice: survivors > 0 ? totalCost / survivors : null, avgRevenuePerBird: i.sold > 0 ? revenue / i.sold : null, costPerSurvivingBird: survivors > 0 ? totalCost / survivors : null },
    provisional: remaining > 0 || i.reserved > 0, warnings,
  };
}
export type BatchReport = ReturnType<typeof buildBatchReport>;
