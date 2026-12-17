import type { BatchReport } from './finance';
import { fcfa, int, pct } from './format';
type Row = [string, string, ('bold' | 'good' | 'bad')?];
const kg = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;

export function reportSections(r: BatchReport): { title: string; rows: Row[] }[] {
  const p = r.production, f = r.financial;
  const sign = (n: number): 'good' | 'bad' => (n >= 0 ? 'good' : 'bad');
  return [
    { title: 'Production performance', rows: [
      ['Chicks placed', int(p.initialChicks)], ['Deaths', int(p.deaths)], ['Mortality (deaths / chicks placed)', pct(p.mortalityPct)], ['Birds culled', int(p.culls)],
      ['Surviving birds', int(p.survivingBirds)], ['Birds sold', int(p.sold)], ['Birds remaining unsold', int(p.remaining)],
      ['Average final weight', p.avgFinalWeightKg === null ? 'Not recorded' : `${p.avgFinalWeightKg.toFixed(2)} kg (${p.weightSource})`],
      ['Live weight sold', p.sold > 0 ? `${kg(p.liveWeightSoldKg)} (weight recorded for ${Math.round(p.weightCoverage * 100)}% of birds sold)` : '-'],
      ['Feed consumed', kg(p.feedKg)], ['Feed per surviving bird', kg(p.feedPerSurvivingBirdKg)],
      ['Feed conversion ratio (FCR)', p.fcr.value === null ? 'Not available' : `${p.fcr.value.toFixed(2)} (${p.fcr.kind})`] ] },
    { title: 'Production costs', rows: [
      ['Chick acquisition', fcfa(f.chickCost)], ['Feed', fcfa(f.feedCost)], ['Veterinary and medication', fcfa(f.vetMedCost)], ['Inventory items used', fcfa(f.inventoryCost)],
      ['Labour', fcfa(f.labourCost)], ['Other operating expenses', fcfa(f.otherOperating)], ['Direct costs', fcfa(f.directCosts), 'bold'],
      ['Allocated overheads', fcfa(f.overhead)], ['Depreciation of equipment and buildings', fcfa(f.depreciation)], ['Total production cost', fcfa(f.totalCost), 'bold'] ] },
    { title: 'Financial results', rows: [
      ['Recognized sales revenue', fcfa(f.revenue)], ['Cash collected', fcfa(f.collected)], ['Outstanding customer payments', fcfa(f.receivable)],
      ['Gross profit (revenue - direct costs)', fcfa(f.grossProfit), sign(f.grossProfit)], ['Net profit (revenue - total cost)', fcfa(f.netProfit), sign(f.netProfit)],
      ['Net profit margin', pct(f.netMarginPct), sign(f.netMarginPct)], ['Return on investment', pct(f.roiPct), sign(f.roiPct)],
      ['Break-even price per bird', f.breakEvenPrice === null ? '-' : fcfa(f.breakEvenPrice), 'bold'], ['Average revenue per bird sold', f.avgRevenuePerBird === null ? '-' : fcfa(f.avgRevenuePerBird)],
      ['Production cost per surviving bird', f.costPerSurvivingBird === null ? '-' : fcfa(f.costPerSurvivingBird)] ] },
  ];
}
export const reportNotes = [
  'Net profit = recognized sales revenue - total batch costs. Recognized revenue is the value of active sales; cash collected and unpaid balances are shown separately.',
  'Break-even price per bird = total production cost / surviving birds. Chicks, feed and inventory items are costed when bought or used; equipment is depreciated over its useful life.',
  'FCR = feed consumed (kg) / live weight gain (kg). It is "measured" only when the day-old weight, a recent weigh-in and the weight of birds sold are all recorded.',
];
