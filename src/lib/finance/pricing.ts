import { breakEvenPrice } from './sales';

export interface DemandPoint { price: number; birds: number }
export interface PricingInput {
  totalBatchCost: number;          // whole-batch cost (sunk for the optimisation)
  revenueAlready: number;          // recognized revenue from birds already sold (avoid double counting)
  availableBirds: number;          // remaining saleable inventory
  saleableBirdsTotal: number;      // for the whole-batch break-even
  demandPoints: DemandPoint[];     // farmer-entered or estimated; NEVER fabricated
  marketPrice?: number;            // farmer-entered local price
  sellingCostPerBird: number;      // processing + transport + packaging
  unsoldCostPerBird: number;       // holding / disposal cost per unsold bird
  extraCandidates?: number[];
  markups?: number[];              // default 5,10,15,20 %
  priority?: 'profit' | 'clearance';
}
export interface Outcome { price: number; sold: number; revenue: number; sellingCosts: number; unsold: number; netProfit: number; marginPct: number; aboveBreakEven: boolean; sellThrough: number }

/** Piecewise-linear demand, clamped at the ends, monotone non-increasing in price. */
export function demandAt(points: DemandPoint[], price: number): number {
  const p = [...points].sort((a, b) => a.price - b.price);
  if (!p.length) return 0;
  if (price <= p[0].price) return p[0].birds;
  if (price >= p[p.length - 1].price) return p[p.length - 1].birds;
  for (let i = 1; i < p.length; i++) if (price <= p[i].price) {
    const a = p[i - 1], b = p[i], t = (price - a.price) / (b.price - a.price);
    return Math.min(a.birds, a.birds + t * (b.birds - a.birds));
  }
  return 0;
}
/** Log-log OLS: ln q = a + b ln P. Returns null when data is insufficient or elasticity is not negative. */
export function fitDemand(history: DemandPoint[]): { a: number; b: number; r2: number; n: number } | null {
  const h = history.filter(x => x.price > 0 && x.birds > 0);
  if (h.length < 6 || new Set(h.map(x => x.price)).size < 3) return null;
  const xs = h.map(x => Math.log(x.price)), ys = h.map(x => Math.log(x.birds));
  const n = h.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  const sxy = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0), sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const b = sxy / sxx, a = my - b * mx;
  const ssTot = ys.reduce((s, y) => s + (y - my) ** 2, 0), ssRes = ys.reduce((s, y, i) => s + (y - (a + b * xs[i])) ** 2, 0);
  return b < 0 ? { a, b, r2: ssTot ? 1 - ssRes / ssTot : 0, n } : null;
}

export function evaluate(inp: PricingInput, price: number, demandScale = 1): Outcome {
  const sold = Math.min(inp.availableBirds, Math.floor(demandAt(inp.demandPoints, price) * demandScale));
  const revenue = price * sold, sellingCosts = inp.sellingCostPerBird * sold, unsold = inp.availableBirds - sold;
  const net = inp.revenueAlready + revenue - sellingCosts - unsold * inp.unsoldCostPerBird - inp.totalBatchCost;
  const totalRev = inp.revenueAlready + revenue;
  return { price: Math.round(price), sold, revenue: Math.round(revenue), sellingCosts: Math.round(sellingCosts), unsold,
    netProfit: Math.round(net), marginPct: totalRev > 0 ? (net / totalRev) * 100 : 0, aboveBreakEven: net >= 0,
    sellThrough: inp.availableBirds ? sold / inp.availableBirds : 0 };
}

export function recommend(inp: PricingInput) {
  const be = breakEvenPrice(inp.totalBatchCost, inp.saleableBirdsTotal);
  const remainingBE = inp.availableBirds > 0 ? Math.max(0, inp.totalBatchCost - inp.revenueAlready) / inp.availableBirds + inp.sellingCostPerBird : be;
  const warnings: string[] = [];
  if (inp.demandPoints.length === 0) {
    return { status: 'insufficient_data' as const, breakEven: Math.round(be), remainingBreakEven: Math.round(remainingBE), marketPrice: inp.marketPrice,
      warnings: ['No demand data entered. Enter expected birds at 2+ price levels. No price is recommended.'] };
  }
  const markups = inp.markups ?? [0.05, 0.1, 0.15, 0.2];
  const cand = new Set<number>([Math.round(remainingBE), ...markups.map(m => Math.round(remainingBE * (1 + m))), ...(inp.extraCandidates ?? [])]);
  if (inp.marketPrice) cand.add(Math.round(inp.marketPrice));
  for (const d of inp.demandPoints) cand.add(Math.round(d.price));
  const table = [...cand].filter(p => p > 0).sort((a, b) => a - b).map(p => evaluate(inp, p));
  const best = table.reduce((m, o) => o.netProfit > m.netProfit || (o.netProfit === m.netProfit && o.price < m.price) ? o : m);
  const viable = table.filter(o => o.price >= remainingBE);
  const pool = viable.length ? viable : table;
  const fast = pool.filter(o => o.sellThrough >= 0.95);
  const competitive = fast.length ? fast.reduce((m, o) => o.netProfit > m.netProfit ? o : m) : pool.reduce((m, o) => o.sold > m.sold ? o : m);
  const mid = pool.filter(o => o.sellThrough >= 0.75);
  const balanced = mid.length ? mid.reduce((m, o) => o.netProfit > m.netProfit ? o : m) : best;
  const chosen = inp.priority === 'clearance' ? competitive : best;

  const n = inp.demandPoints.length;
  const confidence: 'low' | 'medium' | 'high' = n >= 5 && inp.marketPrice ? 'medium' : 'low';
  if (n < 3) warnings.push('Fewer than 3 demand points: recommendation is provisional.');
  if (!inp.marketPrice) warnings.push('No local market price entered: recommendation is provisional.');
  if (chosen.price < remainingBE) warnings.push('WARNING: recommended price is below break-even.');
  if (best.sellThrough < 0.5) warnings.push(`Profit-maximizing price sells only ${Math.round(best.sellThrough * 100)}% of birds; consider a lower price to clear stock.`);
  if (best.netProfit < 0) warnings.push('No tested price recovers total batch costs; the loss is minimized, not eliminated.');
  const sens = [0.8, 1.2].map(s => evaluate(inp, best.price, s).netProfit);
  return { status: 'ok' as const, breakEven: Math.round(be), remainingBreakEven: Math.round(remainingBE), marketPrice: inp.marketPrice,
    recommended: chosen, scenarios: { competitive, balanced, profitMax: best }, table,
    gapToMarket: inp.marketPrice ? chosen.price - inp.marketPrice : null,
    sensitivity: { demandMinus20Profit: sens[0], demandPlus20Profit: sens[1] },
    confidence, provisional: confidence === 'low', warnings,
    note: 'Recommendation only. The farmer must approve any selling price.' };
}

/** Group historical sale lines by week (Monday start): weighted-average price and birds sold per week. */
export function weeklyDemandHistory(lines: { date: string; birds: number; price: number }[]): DemandPoint[] {
  const wk = new Map<string, { birds: number; value: number }>();
  for (const l of lines) {
    const d = new Date(l.date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const k = d.toISOString().slice(0, 10), e = wk.get(k) ?? { birds: 0, value: 0 }; e.birds += l.birds; e.value += l.birds * l.price; wk.set(k, e);
  }
  return [...wk.values()].filter(e => e.birds > 0).map(e => ({ price: e.value / e.birds, birds: e.birds }));
}
/** Expected birds over `weeks` at each price, from a fitted log-log weekly demand curve. For the farmer to review, never applied automatically. */
export function demandFromFit(fit: { a: number; b: number }, prices: number[], weeks: number): DemandPoint[] {
  return prices.map(p => ({ price: p, birds: Math.round(Math.exp(fit.a) * p ** fit.b * weeks) }));
}
/** Checks farmer-entered demand points. Returns a message, or null when usable. */
export function demandIssues(points: DemandPoint[]): string | null {
  if (points.length < 2) return 'Enter expected birds for at least 2 different prices.';
  if (points.some(p => !(p.price > 0))) return 'Prices must be above 0.';
  if (points.some(p => !Number.isInteger(p.birds) || p.birds < 0)) return 'Expected birds must be whole numbers, 0 or more.';
  if (new Set(points.map(p => p.price)).size !== points.length) return 'Each price can only appear once.';
  const s = [...points].sort((a, b) => a.price - b.price);
  for (let i = 1; i < s.length; i++) if (s[i].birds > s[i - 1].birds) return 'Expected birds go up when the price goes up. Higher prices should not sell more birds.';
  return null;
}
