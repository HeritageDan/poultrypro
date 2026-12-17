import { buildBatchReport, ReportInputs } from './finance';

export interface BatchRow { id: string; code: string; name: string; status: string; acquisition_date: string; chicks_purchased: number; start_avg_weight_g: number | null }
export interface CostRow { batch_id: string; feed_cost: number; inventory_cost: number; overhead: number; depreciation: number; total_cost: number }
export interface BalRow { batch_id: string; status: string; alive_unsold: number; available: number }
export interface DailyRow { batch_id: string; record_date: string; shift: string; opening_population: number; deaths: number; culls: number; additions: number; transfers_in: number; transfers_out: number; closing_population: number; feed_kg: number; avg_weight_g: number | null; created_at?: string }
export interface ExpRow { batch_id: string | null; expense_date: string; category: string; cost_type: string; total_amount: number }
export interface FeedPurchase { feed_type_id: string; quantity_kg: number; total_price: number }
export interface FeedCons { batch_id: string; feed_type_id: string; consumed_on: string; quantity_kg: number; wasted_kg: number }
export interface InvMove { item_id: string; batch_id: string | null; moved_on: string; quantity: number; reason: string; unit_cost: number | null }
export interface SaleItemRow { sale_id: string; batch_id: string; birds: number; avg_weight_kg: number | null; unit_price: number }
export interface SaleRow { sale_id: string; customer_id: string | null; sale_date: string; status: string; gross: number; total: number; paid: number; outstanding: number; birds: number; receipt_no: number }
export interface PayRow { sale_id: string; paid_on: string; amount: number }
export interface CustRow { id: string; name: string }
export interface ScnRow { batch_id: string; created_at: string; approved_price: number | null; results: { recommended?: { price: number }; breakEven?: number; confidence?: string } | null }
export interface Raw { batches: BatchRow[]; cost: CostRow[]; balance: BalRow[]; daily: DailyRow[]; expenses: ExpRow[]; feedPurchases: FeedPurchase[]; feedCons: FeedCons[]; invMoves: InvMove[];
  saleItems: SaleItemRow[]; sales: SaleRow[]; payments: PayRow[]; customers: CustRow[]; scenarios: ScnRow[] }

export type Kind = 'text' | 'int' | 'money' | 'pct' | 'dec' | 'kg';
export interface Col { label: string; kind: Kind }
export type Cell = string | number | null;
export interface Table { title: string; cols: Col[]; rows: Cell[][] }
export interface Filter { batchId: string; from: string; to: string }

const inRange = (d: string, f: Filter) => (!f.from || d >= f.from) && (!f.to || d <= f.to);
const ids = (raw: Raw, f: Filter) => new Set(f.batchId ? [f.batchId] : raw.batches.map(b => b.id));
export const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const weekStart = (d: string) => addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Same facts the end-of-batch report uses, built from loaded rows so every screen shares one calculation. */
export function reportInputsFor(raw: Raw, b: BatchRow): ReportInputs {
  const d = raw.daily.filter(x => x.batch_id === b.id);
  const latest = d.filter(x => x.avg_weight_g !== null).sort((x, y) => (x.record_date + (x.created_at ?? '')).localeCompare(y.record_date + (y.created_at ?? ''))).pop();
  const c = raw.cost.find(x => x.batch_id === b.id);
  const dir: Record<string, number> = {}; for (const e of raw.expenses) if (e.batch_id === b.id && e.cost_type === 'direct') dir[e.category] = (dir[e.category] ?? 0) + e.total_amount;
  const sale = new Map(raw.sales.map(s => [s.sale_id, s])); const per = new Map<string, { gross: number; birds: number; wkg: number; wb: number }>(); let reserved = 0;
  for (const it of raw.saleItems) { if (it.batch_id !== b.id) continue; const s = sale.get(it.sale_id); if (!s) continue;
    if (s.status === 'reserved') reserved += it.birds; if (s.status !== 'active') continue;
    const e = per.get(it.sale_id) ?? { gross: 0, birds: 0, wkg: 0, wb: 0 }; e.gross += it.birds * it.unit_price; e.birds += it.birds;
    if (it.avg_weight_kg !== null) { e.wkg += it.birds * it.avg_weight_kg; e.wb += it.birds; } per.set(it.sale_id, e); }
  let sold = 0, rec = 0, col = 0, wkg = 0, wb = 0;
  for (const [sid, e] of per) { const s = sale.get(sid)!; const share = s.gross > 0 ? e.gross / s.gross : 0; rec += s.total * share; col += s.paid * share; sold += e.birds; wkg += e.wkg; wb += e.wb; }
  return { batch: { code: b.code, name: b.name, chicks: b.chicks_purchased, startWeightG: b.start_avg_weight_g },
    deaths: d.reduce((a, x) => a + x.deaths, 0), culls: d.reduce((a, x) => a + x.culls, 0), netOther: d.reduce((a, x) => a + x.additions + x.transfers_in - x.transfers_out, 0),
    feedKg: d.reduce((a, x) => a + x.feed_kg, 0), ledgerFeedKg: raw.feedCons.filter(x => x.batch_id === b.id).reduce((a, x) => a + x.quantity_kg, 0), latestWeightG: latest?.avg_weight_g ?? null,
    sold, reserved, soldWeightKg: wkg, weighedBirds: wb, directByCategory: dir, feedCost: c?.feed_cost ?? 0, inventoryCost: c?.inventory_cost ?? 0, overhead: c?.overhead ?? 0, depreciation: c?.depreciation ?? 0,
    recognizedRevenue: rec, collected: col };
}
export interface Metric { batch: BatchRow; inputs: ReportInputs; report: ReturnType<typeof buildBatchReport> }
export function batchMetrics(raw: Raw, f?: Filter): Metric[] {
  const s = f ? ids(raw, f) : null;
  return raw.batches.filter(b => !s || s.has(b.id)).map(b => { const inputs = reportInputsFor(raw, b); return { batch: b, inputs, report: buildBatchReport(inputs) }; });
}
export function kpis(m: Metric[], raw: Raw) {
  const sum = (fn: (x: Metric) => number) => m.reduce((a, x) => a + fn(x), 0);
  const chicks = sum(x => x.batch.chicks_purchased), survivors = sum(x => x.report.production.survivingBirds), sold = sum(x => x.report.production.sold), cost = sum(x => x.report.financial.totalCost), rev = sum(x => x.report.financial.revenue);
  const active = m.filter(x => x.batch.status === 'active'); const act = new Set(active.map(x => x.batch.id));
  return { activeBatches: active.length, chicks, liveBirds: raw.balance.filter(b => act.has(b.batch_id)).reduce((a, b) => a + b.alive_unsold, 0), mortalityPct: chicks > 0 ? (sum(x => x.report.production.deaths) / chicks) * 100 : 0,
    feedKg: sum(x => x.report.production.feedKg), cost, revenue: rev, receivable: sum(x => x.report.financial.receivable), net: rev - cost, costPerSurvivor: survivors > 0 ? cost / survivors : null, avgPrice: sold > 0 ? rev / sold : null };
}
export function expenditureBreakdown(m: Metric[]) {
  const t = (fn: (x: Metric['report']['financial']) => number) => m.reduce((a, x) => a + fn(x.report.financial), 0);
  return [['Chicks', t(f => f.chickCost)], ['Feed', t(f => f.feedCost)], ['Vet & medication', t(f => f.vetMedCost)], ['Inventory used', t(f => f.inventoryCost)], ['Labour', t(f => f.labourCost)],
    ['Other operating', t(f => f.otherOperating)], ['Overhead', t(f => f.overhead)], ['Depreciation', t(f => f.depreciation)]].map(([name, value]) => ({ name: name as string, value: Math.round(value as number) })).filter(x => x.value > 0);
}

// ---- time series (date filter applies here) ----
const dailyIn = (raw: Raw, f: Filter) => { const s = ids(raw, f); return raw.daily.filter(x => s.has(x.batch_id) && inRange(x.record_date, f)); };
export function mortalitySeries(raw: Raw, f: Filter) {
  const g = new Map<string, { d: number; o: number }>(); for (const x of dailyIn(raw, f)) { const e = g.get(x.record_date) ?? { d: 0, o: 0 }; e.d += x.deaths; e.o += x.opening_population; g.set(x.record_date, e); }
  return [...g].sort(([a], [b]) => a.localeCompare(b)).map(([date, e]) => ({ date, mortality: e.o > 0 ? r2((e.d / e.o) * 100) : 0 }));
}
export function feedSeries(raw: Raw, f: Filter) {
  const g = new Map<string, number>(); for (const x of dailyIn(raw, f)) g.set(x.record_date, (g.get(x.record_date) ?? 0) + x.feed_kg);
  return [...g].sort(([a], [b]) => a.localeCompare(b)).map(([date, feedKg]) => ({ date, feedKg: r2(feedKg) }));
}
/** Costs by date (accrual: expenses on their date, feed and inventory when used). Capital items are excluded here; depreciation is in batch totals. */
export function costEvents(raw: Raw, f: Filter): { date: string; amount: number }[] {
  const s = ids(raw, f), out: { date: string; amount: number }[] = [];
  for (const e of raw.expenses) if (e.batch_id && s.has(e.batch_id) && e.cost_type !== 'capital') out.push({ date: e.expense_date, amount: e.total_amount });
  const kgAvg = new Map<string, number>(); const agg = new Map<string, { kg: number; p: number }>();
  for (const p of raw.feedPurchases) { const e = agg.get(p.feed_type_id) ?? { kg: 0, p: 0 }; e.kg += p.quantity_kg; e.p += p.total_price; agg.set(p.feed_type_id, e); }
  for (const [k, e] of agg) if (e.kg > 0) kgAvg.set(k, e.p / e.kg);
  for (const c of raw.feedCons) if (s.has(c.batch_id)) out.push({ date: c.consumed_on, amount: (c.quantity_kg + c.wasted_kg) * (kgAvg.get(c.feed_type_id) ?? 0) });
  const uAgg = new Map<string, { q: number; v: number }>(); for (const m of raw.invMoves) if (m.reason === 'purchase' && m.unit_cost !== null) { const e = uAgg.get(m.item_id) ?? { q: 0, v: 0 }; e.q += m.quantity; e.v += m.quantity * m.unit_cost; uAgg.set(m.item_id, e); }
  for (const m of raw.invMoves) if ((m.reason === 'consumption' || m.reason === 'waste') && m.batch_id && s.has(m.batch_id)) { const u = uAgg.get(m.item_id); out.push({ date: m.moved_on, amount: -m.quantity * (u && u.q > 0 ? u.v / u.q : 0) }); }
  return out.filter(x => inRange(x.date, f));
}
/** Recognized revenue by sale date, shared across batches in proportion to each batch's share of a sale. */
export function revenueEvents(raw: Raw, f: Filter): { date: string; amount: number; sale: string }[] {
  const s = ids(raw, f), sale = new Map(raw.sales.map(x => [x.sale_id, x])); const out: { date: string; amount: number; sale: string }[] = [];
  for (const it of raw.saleItems) { const x = sale.get(it.sale_id); if (!x || x.status !== 'active' || !s.has(it.batch_id) || !inRange(x.sale_date, f) || x.gross <= 0) continue; out.push({ date: x.sale_date, amount: (x.total * it.birds * it.unit_price) / x.gross, sale: it.sale_id }); }
  return out;
}
export function revenueCostSeries(raw: Raw, f: Filter) {
  const g = new Map<string, { revenue: number; cost: number }>(); const get = (d: string) => { const k = weekStart(d); const e = g.get(k) ?? { revenue: 0, cost: 0 }; g.set(k, e); return e; };
  for (const r of revenueEvents(raw, f)) get(r.date).revenue += r.amount; for (const c of costEvents(raw, f)) get(c.date).cost += c.amount;
  return [...g].sort(([a], [b]) => a.localeCompare(b)).map(([week, e]) => ({ week, revenue: Math.round(e.revenue), cost: Math.round(e.cost) }));
}

// ---- data reports ----
const T = (title: string, cols: [string, Kind][], rows: Cell[][]): Table => ({ title, cols: cols.map(([label, kind]) => ({ label, kind })), rows });
const code = (raw: Raw, id: string) => raw.batches.find(b => b.id === id)?.code ?? '?';
export function dailyReport(raw: Raw, f: Filter): Table {
  const rows = dailyIn(raw, f).sort((a, b) => b.record_date.localeCompare(a.record_date) || code(raw, a.batch_id).localeCompare(code(raw, b.batch_id)));
  return T('Daily production', [['Date', 'text'], ['Batch', 'text'], ['Shift', 'text'], ['Opening birds', 'int'], ['Deaths', 'int'], ['Culls', 'int'], ['Closing birds', 'int'], ['Feed (kg)', 'dec'], ['Avg weight (g)', 'int'], ['Daily mortality %', 'pct']],
    rows.map(x => [x.record_date, code(raw, x.batch_id), x.shift, x.opening_population, x.deaths, x.culls, x.closing_population, x.feed_kg, x.avg_weight_g, x.opening_population > 0 ? r2((x.deaths / x.opening_population) * 100) : 0]));
}
export function weeklyReport(raw: Raw, f: Filter): Table {
  const g = new Map<string, DailyRow[]>(); for (const x of dailyIn(raw, f).sort((a, b) => a.record_date.localeCompare(b.record_date))) { const k = `${weekStart(x.record_date)}|${x.batch_id}`; g.set(k, [...(g.get(k) ?? []), x]); }
  const rows = [...g].sort(([a], [b]) => b.localeCompare(a)).map(([k, d]) => { const [wk, b] = k.split('|'); const deaths = d.reduce((a, x) => a + x.deaths, 0), opening = d[0].opening_population; const w = [...d].reverse().find(x => x.avg_weight_g !== null);
    return [wk, code(raw, b), opening, deaths, d.reduce((a, x) => a + x.culls, 0), d[d.length - 1].closing_population, r2(d.reduce((a, x) => a + x.feed_kg, 0)), w?.avg_weight_g ?? null, opening > 0 ? r2((deaths / opening) * 100) : 0] as Cell[]; });
  return T('Weekly production', [['Week starting', 'text'], ['Batch', 'text'], ['Birds at week start', 'int'], ['Deaths', 'int'], ['Culls', 'int'], ['Birds at week end', 'int'], ['Feed (kg)', 'dec'], ['Last avg weight (g)', 'int'], ['Weekly mortality %', 'pct']], rows);
}
export function monthlyFinancial(raw: Raw, f: Filter): Table {
  const s = ids(raw, f), m = new Map<string, { rev: number; cash: number; cost: number }>(); const get = (d: string) => { const e = m.get(d.slice(0, 7)) ?? { rev: 0, cash: 0, cost: 0 }; m.set(d.slice(0, 7), e); return e; };
  for (const r of revenueEvents(raw, f)) get(r.date).rev += r.amount; for (const c of costEvents(raw, f)) get(c.date).cost += c.amount;
  const sale = new Map(raw.sales.map(x => [x.sale_id, x])); const share = new Map<string, number>();
  for (const it of raw.saleItems) { const x = sale.get(it.sale_id); if (x && x.gross > 0 && s.has(it.batch_id)) share.set(it.sale_id, (share.get(it.sale_id) ?? 0) + (it.birds * it.unit_price) / x.gross); }
  for (const p of raw.payments) if (share.has(p.sale_id) && inRange(p.paid_on, f)) get(p.paid_on).cash += p.amount * (share.get(p.sale_id) ?? 0);
  const rows = [...m].sort(([a], [b]) => b.localeCompare(a)).map(([k, e]) => [k, Math.round(e.rev), Math.round(e.cash), Math.round(e.cost), Math.round(e.rev - e.cost)] as Cell[]);
  return T('Monthly financial performance', [['Month', 'text'], ['Recognized revenue', 'money'], ['Cash collected', 'money'], ['Operating costs (excl. depreciation)', 'money'], ['Operating result', 'money']], rows);
}
export function feedEfficiency(m: Metric[]): Table {
  return T('Feed efficiency', [['Batch', 'text'], ['Feed (kg)', 'dec'], ['kg per surviving bird', 'dec'], ['FCR', 'dec'], ['FCR basis', 'text'], ['Feed cost', 'money'], ['Feed % of total cost', 'pct'], ['Avg final weight (kg)', 'dec']],
    m.map(x => { const p = x.report.production, f = x.report.financial; return [x.batch.code, r2(p.feedKg), r2(p.feedPerSurvivingBirdKg), p.fcr.value === null ? null : r2(p.fcr.value), p.fcr.kind, f.feedCost, f.totalCost > 0 ? r2((f.feedCost / f.totalCost) * 100) : 0, p.avgFinalWeightKg === null ? null : r2(p.avgFinalWeightKg)]; }));
}
export function mortalityAnalysis(raw: Raw, m: Metric[]): Table {
  return T('Mortality analysis', [['Batch', 'text'], ['Chicks placed', 'int'], ['Deaths', 'int'], ['Mortality %', 'pct'], ['Culls', 'int'], ['First-week deaths', 'int'], ['First week as % of deaths', 'pct'], ['Worst day', 'text'], ['Worst day mortality %', 'pct']],
    m.map(x => { const d = raw.daily.filter(r => r.batch_id === x.batch.id); const wk1 = d.filter(r => r.record_date < addDays(x.batch.acquisition_date, 7)).reduce((a, r) => a + r.deaths, 0);
      const worst = d.filter(r => r.opening_population > 0).sort((a, b) => b.deaths / b.opening_population - a.deaths / a.opening_population)[0]; const p = x.report.production;
      return [x.batch.code, p.initialChicks, p.deaths, r2(p.mortalityPct), p.culls, wk1, p.deaths > 0 ? r2((wk1 / p.deaths) * 100) : 0, worst && worst.deaths > 0 ? worst.record_date : null, worst && worst.deaths > 0 ? r2((worst.deaths / worst.opening_population) * 100) : null]; }));
}
export function salesPerformance(m: Metric[], raw: Raw): Table {
  return T('Sales performance', [['Batch', 'text'], ['Birds sold', 'int'], ['Revenue', 'money'], ['Average price per bird', 'money'], ['Cash collected', 'money'], ['Still owed', 'money'], ['Birds reserved', 'int'], ['Birds available', 'int']],
    m.map(x => { const f = x.report.financial, b = raw.balance.find(y => y.batch_id === x.batch.id); return [x.batch.code, x.report.production.sold, f.revenue, f.avgRevenuePerBird === null ? null : Math.round(f.avgRevenuePerBird), f.collected, f.receivable, x.report.production.reserved, b?.available ?? 0]; }));
}
export function customerPerformance(raw: Raw, f: Filter): Table {
  const g = new Map<string, { n: number; birds: number; total: number; paid: number; last: string }>();
  for (const s of raw.sales) { if (s.status !== 'active' || !inRange(s.sale_date, f)) continue; const k = s.customer_id ?? ''; const e = g.get(k) ?? { n: 0, birds: 0, total: 0, paid: 0, last: '' }; e.n++; e.birds += s.birds; e.total += s.total; e.paid += s.paid; if (s.sale_date > e.last) e.last = s.sale_date; g.set(k, e); }
  return T('Customer performance', [['Customer', 'text'], ['Sales', 'int'], ['Birds bought', 'int'], ['Total bought', 'money'], ['Paid', 'money'], ['Still owed', 'money'], ['Average price per bird', 'money'], ['Last purchase', 'text']],
    [...g].sort(([, a], [, b]) => b.total - a.total).map(([k, e]) => [raw.customers.find(c => c.id === k)?.name ?? 'Walk-in customers', e.n, e.birds, Math.round(e.total), Math.round(e.paid), Math.round(e.total - e.paid), e.birds > 0 ? Math.round(e.total / e.birds) : null, e.last]));
}
export function priceOptimizationReport(raw: Raw, f: Filter): Table {
  const s = ids(raw, f);
  return T('Price optimization history', [['Date', 'text'], ['Batch', 'text'], ['Recommended price', 'money'], ['Break-even (batch)', 'money'], ['Confidence', 'text'], ['Approved price', 'money']],
    raw.scenarios.filter(x => s.has(x.batch_id) && inRange(x.created_at.slice(0, 10), f)).sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(x => [x.created_at.slice(0, 10), code(raw, x.batch_id), x.results?.recommended?.price ?? null, x.results?.breakEven ?? null, x.results?.confidence ?? null, x.approved_price]));
}

// ---- multi-batch comparison ----
export function comparisonTable(m: Metric[]): Table {
  const sorted = [...m].sort((a, b) => a.batch.acquisition_date.localeCompare(b.batch.acquisition_date));
  return T('Batch comparison', [['Batch', 'text'], ['Status', 'text'], ['Started', 'text'], ['Chicks', 'int'], ['Mortality %', 'pct'], ['Avg final weight (kg)', 'dec'], ['FCR', 'dec'], ['FCR basis', 'text'], ['Cost per surviving bird', 'money'],
    ['Avg selling price', 'money'], ['Revenue', 'money'], ['Total cost', 'money'], ['Net profit', 'money'], ['Margin %', 'pct'], ['ROI %', 'pct'], ['Provisional', 'text']],
    sorted.map(x => { const p = x.report.production, f = x.report.financial; return [x.batch.code, x.batch.status, x.batch.acquisition_date, p.initialChicks, r2(p.mortalityPct), p.avgFinalWeightKg === null ? null : r2(p.avgFinalWeightKg), p.fcr.value === null ? null : r2(p.fcr.value), p.fcr.kind,
      f.costPerSurvivingBird === null ? null : Math.round(f.costPerSurvivingBird), f.avgRevenuePerBird === null ? null : Math.round(f.avgRevenuePerBird), f.revenue, f.totalCost, f.netProfit, r2(f.netMarginPct), r2(f.roiPct), x.report.provisional ? 'Yes' : 'No']; }));
}
export function costStructureTable(m: Metric[]): Table {
  const pc = (a: number, t: number) => (t > 0 ? r2((a / t) * 100) : 0);
  return T('Cost structure (% of total cost)', [['Batch', 'text'], ['Chicks', 'pct'], ['Feed', 'pct'], ['Vet & medication', 'pct'], ['Labour', 'pct'], ['Other operating + inventory', 'pct'], ['Overhead + depreciation', 'pct'], ['Mortality %', 'pct'], ['FCR', 'dec']],
    m.map(x => { const f = x.report.financial, t = f.totalCost; return [x.batch.code, pc(f.chickCost, t), pc(f.feedCost, t), pc(f.vetMedCost, t), pc(f.labourCost, t), pc(f.otherOperating + f.inventoryCost, t), pc(f.overhead + f.depreciation, t), r2(x.report.production.mortalityPct), x.report.production.fcr.value === null ? null : r2(x.report.production.fcr.value)]; }));
}
export function comparisonInsights(m: Metric[]): string[] {
  const c = m.filter(x => x.report.production.sold > 0); if (c.length < 2) return [];
  const best = <T,>(fn: (x: Metric) => T | null, low: boolean) => { const v = c.map(x => ({ x, v: fn(x) })).filter((y): y is { x: Metric; v: NonNullable<T> } => y.v !== null); if (v.length < 2) return null; return v.reduce((a, b) => (low ? (b.v as number) < (a.v as number) : (b.v as number) > (a.v as number)) ? b : a); };
  const out: string[] = []; const note = (x: Metric) => (x.report.provisional ? ' (provisional)' : '');
  const hi = best(x => x.report.financial.netProfit, false), lo = best(x => x.report.financial.netProfit, true), mort = best(x => x.report.production.mortalityPct, true), cost = best(x => x.report.financial.costPerSurvivingBird, true),
    fcrB = best(x => x.report.production.fcr.value, true), price = best(x => x.report.financial.avgRevenuePerBird, false);
  if (hi && lo && hi.x.batch.id !== lo.x.batch.id) { out.push(`Most profitable: ${hi.x.batch.code}${note(hi.x)}, net profit ${Math.round(hi.v as number).toLocaleString('en-US')} FCFA.`); out.push(`Least profitable: ${lo.x.batch.code}${note(lo.x)}, net profit ${Math.round(lo.v as number).toLocaleString('en-US')} FCFA.`); }
  if (mort) out.push(`Lowest mortality: ${mort.x.batch.code} (${(mort.v as number).toFixed(2)}%).`); if (cost) out.push(`Lowest cost per surviving bird: ${cost.x.batch.code} (${Math.round(cost.v as number).toLocaleString('en-US')} FCFA).`);
  if (fcrB) out.push(`Best FCR: ${fcrB.x.batch.code} (${(fcrB.v as number).toFixed(2)}, ${fcrB.x.report.production.fcr.kind}).`); if (price) out.push(`Highest average selling price: ${price.x.batch.code} (${Math.round(price.v as number).toLocaleString('en-US')} FCFA).`);
  return out;
}
