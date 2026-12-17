import { useCallback, useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { Batch } from '../lib/types';
import { demandFromFit, demandIssues, evaluate, fitDemand, Outcome, PricingInput, recommend, weeklyDemandHistory } from '../lib/finance';
import { generateReport } from '../lib/reports';
import { fcfa, int, num, pct, today } from '../lib/format';
import { Alert, btnCls, btnGhost, Card, Field, inputCls } from '../components/ui';

interface MP { id: string; observed_on: string; source: string | null; price_per_bird: number; sale_format: string }
interface SL { batch_id: string; birds: number; unit_price: number; sales: { sale_date: string } | { sale_date: string }[] | null }
interface Scn { id: string; name: string | null; approved_price: number | null; approved_at: string | null; created_at: string }
type Rep = Awaited<ReturnType<typeof generateReport>>;
const daysAgo = (d: string) => Math.floor((Date.parse(today()) - Date.parse(d)) / 86_400_000);
const money = (n: number) => (n < 0 ? <span className="text-red-700">{fcfa(n)}</span> : <span>{fcfa(n)}</span>);

export default function Pricing() {
  const { farmId } = useAuth();
  const [all, setAll] = useState<Batch[]>([]); const [batchId, setBatchId] = useState(''); const [rep, setRep] = useState<Rep | null>(null);
  const [market, setMarket] = useState<MP[]>([]); const [hist, setHist] = useState<SL[]>([]); const [scns, setScns] = useState<Scn[]>([]);
  const [fmt, setFmt] = useState<'live' | 'dressed'>('live'); const [sell, setSell] = useState('0'); const [unsoldC, setUnsoldC] = useState('0'); const [mOv, setMOv] = useState('');
  const [rows, setRows] = useState([{ price: '', birds: '' }, { price: '', birds: '' }, { price: '', birds: '' }]); const [fromHist, setFromHist] = useState<string | null>(null);
  const [markups, setMarkups] = useState('5,10,15,20'); const [extra, setExtra] = useState(''); const [priority, setPriority] = useState<'profit' | 'clearance'>('profit'); const [weeks, setWeeks] = useState('2');
  const [mf, setMf] = useState({ date: today(), source: '', price: '' }); const [err, setErr] = useState<string | null>(null); const [note, setNote] = useState<string | null>(null);
  const batch = all.find(b => b.id === batchId);

  const loadFarm = useCallback(async () => {
    const [b, m, h] = await Promise.all([supabase.from('batches').select('*').eq('farm_id', farmId).order('acquisition_date', { ascending: false }),
      supabase.from('market_prices').select('*').eq('farm_id', farmId).order('observed_on', { ascending: false }).limit(40),
      supabase.from('sale_items').select('batch_id,birds,unit_price,sales!inner(status,sale_date)').eq('farm_id', farmId).eq('sales.status', 'active')]);
    const e = b.error ?? m.error ?? h.error; if (e) setErr(e.message);
    const bs = (b.data ?? []) as Batch[]; setAll(bs); setMarket((m.data ?? []) as MP[]); setHist((h.data ?? []) as unknown as SL[]);
    setBatchId(id => id || bs.find(x => x.status === 'active')?.id || '');
  }, [farmId]);
  useEffect(() => { void loadFarm(); }, [loadFarm]);

  const loadBatch = useCallback(async () => {
    if (!batchId) return; setRep(null); setErr(null);
    try {
      const [g, d, s] = await Promise.all([generateReport(batchId), supabase.from('demand_estimates').select('price,expected_birds').eq('batch_id', batchId).order('price'),
        supabase.from('pricing_scenarios').select('id,name,approved_price,approved_at,created_at').eq('batch_id', batchId).order('created_at', { ascending: false }).limit(10)]);
      setRep(g); setScns((s.data ?? []) as Scn[]); setFromHist(null);
      const dr = (d.data ?? []) as { price: number; expected_birds: number }[];
      setRows(dr.length ? dr.map(x => ({ price: String(x.price), birds: String(x.expected_birds) })) : [{ price: '', birds: '' }, { price: '', birds: '' }, { price: '', birds: '' }]);
    } catch (e) { setErr((e as Error).message); }
  }, [batchId]);
  useEffect(() => { void loadBatch(); }, [loadBatch]);

  const latest = market.find(m => m.sale_format === fmt); const marketPrice = mOv !== '' ? num(mOv) : latest?.price_per_bird;
  const points = rows.filter(r => r.price !== '' || r.birds !== '').map(r => ({ price: num(r.price), birds: num(r.birds) }));
  const issue = demandIssues(points);
  const avail = rep ? Math.max(0, rep.report.production.remaining - rep.report.production.reserved) : 0;
  const inp: PricingInput | null = rep ? { totalBatchCost: rep.report.financial.totalCost, revenueAlready: rep.report.financial.revenue, availableBirds: avail, saleableBirdsTotal: rep.report.production.survivingBirds,
    demandPoints: issue ? [] : points, marketPrice, sellingCostPerBird: num(sell), unsoldCostPerBird: num(unsoldC), priority,
    markups: markups.split(',').map(x => num(x.trim()) / 100).filter(x => x >= 0), extraCandidates: extra.split(',').map(x => Math.round(num(x.trim()))).filter(x => x > 0) } : null;
  const res = useMemo(() => (inp && inp.saleableBirdsTotal > 0 ? recommend(inp) : null), [rep, rows, sell, unsoldC, mOv, markups, extra, priority, market, fmt]); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = res && res.status === 'ok' ? res : null;

  const curve = useMemo(() => { if (!inp || !ok) return []; const ps = ok.table.map(o => o.price); const lo = Math.min(...ps) * 0.9, hi = Math.max(...ps) * 1.1;
    return Array.from({ length: 41 }, (_, i) => { const p = Math.round(lo + ((hi - lo) * i) / 40); const o = evaluate(inp, p); return { price: p, profit: o.netProfit, sold: o.sold }; }); }, [ok]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(p: PromiseLike<{ error: { message: string } | null }>, after?: () => Promise<void> | void) { setErr(null); const { error } = await p; if (error) setErr(error.message); else await after?.(); }
  const addMarket = () => { if (!(num(mf.price) > 0) || !mf.source.trim()) return setErr('Enter the price and where you saw it (for example the market or shop name).');
    void run(supabase.from('market_prices').insert({ farm_id: farmId, observed_on: mf.date, source: mf.source.trim(), price_per_bird: Math.round(num(mf.price)), sale_format: fmt }), async () => { setMf({ ...mf, price: '' }); await loadFarm(); }); };
  const saveDemand = () => { if (issue) return setErr(issue); void run(supabase.rpc('save_demand_estimates', { p_batch: batchId, p_rows: points.map(p => ({ price: Math.round(p.price), birds: p.birds })) }), () => setNote('Demand estimates saved.')); };
  const payload = (o: Outcome | null) => ({ farm_id: farmId, batch_id: batchId, name: o ? `Price ${o.price}` : 'Saved analysis', inputs: { ...inp, format: fmt }, results: ok ? { recommended: ok.recommended, scenarios: ok.scenarios, breakEven: ok.breakEven, warnings: ok.warnings, confidence: ok.confidence } : {}, approved_price: o ? o.price : null });
  const save = (o: Outcome | null) => { if (o && o.price < (ok?.remainingBreakEven ?? 0) && !window.confirm(`${fcfa(o.price)} is below break-even (${fcfa(ok?.remainingBreakEven ?? 0)}). Approve it anyway?`)) return;
    void run(supabase.from('pricing_scenarios').insert(payload(o)), async () => { setNote(o ? `Price ${fcfa(o.price)} approved and recorded. Enter it manually on sales; it is never applied automatically.` : 'Analysis saved.'); await loadBatch(); }); };
  function fillFromHistory() {
    setNote(null); const fit = fitDemand(weeklyDemandHistory(hist.map(h => ({ date: (Array.isArray(h.sales) ? h.sales[0] : h.sales)?.sale_date ?? '', birds: h.birds, price: h.unit_price })).filter(x => x.date)));
    if (!fit || fit.r2 < 0.3) return setErr('Not enough usable sales history: you need at least 6 weeks of sales at 3 or more different prices that follow a clear pattern. Enter demand yourself.');
    const be = res?.remainingBreakEven ?? 0; if (!be) return setErr('Load a batch first.');
    const pts = demandFromFit(fit, [0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.3].map(m => Math.round((be * m) / 50) * 50), Math.max(0.5, num(weeks)));
    setRows(pts.map(p => ({ price: String(p.price), birds: String(p.birds) }))); setFromHist(`Estimated from ${fit.n} weeks of your past sales (fit quality R² ${fit.r2.toFixed(2)}, price sensitivity ${fit.b.toFixed(2)}). Review and adjust before relying on it.`); }

  const byBatch = Object.values(hist.reduce<Record<string, { code: string; birds: number; value: number }>>((a, h) => { const c = all.find(b => b.id === h.batch_id)?.code ?? '?'; const e = a[h.batch_id] ?? { code: c, birds: 0, value: 0 }; e.birds += h.birds; e.value += h.birds * h.unit_price; a[h.batch_id] = e; return a; }, {}));
  const age = batch ? daysAgo(batch.acquisition_date) : 0; const stale = latest ? daysAgo(latest.observed_on) : 0;
  const cards: [string, Outcome | undefined, string][] = ok ? [['Competitive', ok.scenarios.competitive, 'Sells faster at a lower price'], ['Balanced', ok.scenarios.balanced, 'Balance between demand and profit'], ['Profit-maximizing', ok.scenarios.profitMax, 'Highest modelled total profit']] : [];
  const sens = (o: Outcome) => inp ? [evaluate(inp, o.price, 0.8).netProfit, evaluate(inp, o.price, 1.2).netProfit] : [0, 0];

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Price Optimization</h1>
      {err && <Alert kind="error">{err}</Alert>}{note && <Alert kind="info">{note}</Alert>}
      <Alert kind="info">This tool only suggests prices. It uses the market prices and demand you enter, and never changes a sales price by itself. Approving a price records your decision.</Alert>
      <Card className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="col-span-2"><Field label="Batch"><select className={inputCls} value={batchId} onChange={e => setBatchId(e.target.value)}>{all.filter(b => b.status === 'active').map(b => <option key={b.id} value={b.id}>{b.code} - {b.name}</option>)}</select></Field></div>
        <Field label="Selling format"><select className={inputCls} value={fmt} onChange={e => setFmt(e.target.value as 'live' | 'dressed')}><option value="live">Live birds</option><option value="dressed">Dressed birds</option></select></Field>
        <Field label="Objective"><select className={inputCls} value={priority} onChange={e => setPriority(e.target.value as 'profit' | 'clearance')}><option value="profit">Maximize total profit</option><option value="clearance">Clear stock faster</option></select></Field>
        {batch && rep && <div className="col-span-2 text-sm md:col-span-4">Batch age: {age} days{batch.planned_days ? ` (planned ${batch.planned_days})` : ''}. Survivors {int(rep.report.production.survivingBirds)}, sold {int(rep.report.production.sold)}, reserved {rep.report.production.reserved}, <b>available to price {int(avail)}</b>. Total cost so far {fcfa(rep.report.financial.totalCost)}; revenue already earned {fcfa(rep.report.financial.revenue)}.
          {batch.planned_days && age >= batch.planned_days && priority === 'profit' && <span className="text-amber-700"> The batch has reached its planned duration: consider "Clear stock faster".</span>}</div>}
      </Card>
      {rep && avail === 0 && <Alert kind="warn">No birds are available to price (all are sold or reserved).</Alert>}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-3"><h2 className="font-semibold">Local market price (you enter it)</h2>
          <div className="grid grid-cols-3 gap-2"><Field label="Date"><input type="date" max={today()} className={inputCls} value={mf.date} onChange={e => setMf({ ...mf, date: e.target.value })} /></Field>
            <Field label="Seen where"><input className={inputCls} value={mf.source} onChange={e => setMf({ ...mf, source: e.target.value })} placeholder="Market / shop" /></Field>
            <Field label={`Price (${fmt})`}><input type="number" min="1" className={inputCls} value={mf.price} onChange={e => setMf({ ...mf, price: e.target.value })} /></Field></div>
          <button className={btnGhost} onClick={addMarket}>Save market price</button>
          {latest ? <p className="text-sm">Latest: <b>{fcfa(latest.price_per_bird)}</b> ({latest.source}, {latest.observed_on}).{stale > 14 && <span className="text-amber-700"> This price is {stale} days old.</span>}</p> : <p className="text-sm text-amber-700">No {fmt} market price entered yet.</p>}
          <Field label="Use a different market price for this analysis" hint="Leave empty to use the latest entry"><input type="number" min="1" className={inputCls} value={mOv} onChange={e => setMOv(e.target.value)} /></Field>
          <div className="text-xs text-slate-500">{market.filter(m => m.sale_format === fmt).slice(0, 4).map(m => <div key={m.id} className="flex justify-between"><span>{m.observed_on} {m.source}</span>
            <span>{fcfa(m.price_per_bird)} <button className="underline" onClick={() => run(supabase.from('market_prices').delete().eq('id', m.id), loadFarm)}>remove</button></span></div>)}</div></Card>
        <Card className="space-y-3"><h2 className="font-semibold">Expected demand (how many birds you could sell at each price)</h2>
          {rows.map((r, i) => <div key={i} className="grid grid-cols-5 gap-2"><div className="col-span-2"><input type="number" min="1" placeholder="Price" className={inputCls} value={r.price} onChange={e => { setFromHist(null); setRows(rows.map((x, j) => j === i ? { ...x, price: e.target.value } : x)); }} /></div>
            <div className="col-span-2"><input type="number" min="0" placeholder="Birds" className={inputCls} value={r.birds} onChange={e => { setFromHist(null); setRows(rows.map((x, j) => j === i ? { ...x, birds: e.target.value } : x)); }} /></div>
            <button className={btnGhost} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button></div>)}
          <div className="flex flex-wrap items-end gap-2"><button className={btnGhost} onClick={() => setRows([...rows, { price: '', birds: '' }])}>Add price</button><button className={btnGhost} onClick={saveDemand}>Save demand</button>
            <Field label="Selling period (weeks)"><input type="number" min="0.5" step="0.5" className={`${inputCls} w-24`} value={weeks} onChange={e => setWeeks(e.target.value)} /></Field><button className={btnGhost} onClick={fillFromHistory}>Estimate from my past sales</button></div>
          {issue && points.length > 0 && <Alert kind="warn">{issue}</Alert>}{fromHist && <Alert kind="info">{fromHist}</Alert>}</Card></div>
      <Card className="grid grid-cols-2 gap-3 md:grid-cols-4"><Field label="Selling cost per bird (transport, processing)"><input type="number" min="0" className={inputCls} value={sell} onChange={e => setSell(e.target.value)} /></Field>
        <Field label="Holding / disposal cost per unsold bird"><input type="number" min="0" className={inputCls} value={unsoldC} onChange={e => setUnsoldC(e.target.value)} /></Field>
        <Field label="Markups over break-even to test (%)"><input className={inputCls} value={markups} onChange={e => setMarkups(e.target.value)} /></Field>
        <Field label="Other prices to test (FCFA, comma-separated)"><input className={inputCls} value={extra} onChange={e => setExtra(e.target.value)} /></Field></Card>
      {res && res.status === 'insufficient_data' && <Alert kind="warn">{res.warnings[0]} Break-even for the whole batch: {fcfa(res.breakEven)} per bird. Break-even for the remaining birds: {fcfa(res.remainingBreakEven)}.</Alert>}
      {ok && inp && <>
        {ok.warnings.map(w => <Alert key={w} kind={w.startsWith('WARNING') ? 'error' : 'warn'}>{w}</Alert>)}
        <Card className="space-y-2"><h2 className="text-lg font-semibold">Recommendation {ok.provisional && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Provisional</span>}</h2>
          <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            <div><div className="text-xs text-slate-500">Recommended price per bird</div><div className="text-2xl font-bold text-emerald-800">{fcfa(ok.recommended.price)}</div></div>
            <div><div className="text-xs text-slate-500">Break-even (batch / remaining)</div><div>{fcfa(ok.breakEven)} / {fcfa(ok.remainingBreakEven)}</div></div>
            <div><div className="text-xs text-slate-500">Local market price</div><div>{marketPrice ? fcfa(marketPrice) : 'Not entered'}{ok.gapToMarket !== null && <span className="text-slate-500"> ({ok.gapToMarket >= 0 ? '+' : ''}{fcfa(ok.gapToMarket)})</span>}</div></div>
            <div><div className="text-xs text-slate-500">Confidence</div><div className="capitalize">{ok.confidence}</div></div>
            <div><div className="text-xs text-slate-500">Expected birds sold / unsold</div><div>{ok.recommended.sold} / {ok.recommended.unsold}</div></div>
            <div><div className="text-xs text-slate-500">Revenue from remaining birds</div><div>{fcfa(ok.recommended.revenue)}</div></div>
            <div><div className="text-xs text-slate-500">Expected net profit (whole batch)</div><div className="font-semibold">{money(ok.recommended.netProfit)}</div></div>
            <div><div className="text-xs text-slate-500">Expected margin</div><div>{pct(ok.recommended.marginPct)}</div></div></div>
          <div className="text-xs text-slate-600"><b>Assumptions:</b> demand is {inp.demandPoints.length} price points {fromHist ? 'estimated from your past sales' : 'entered by you'}, joined by straight lines and held flat outside them. Selling cost {fcfa(inp.sellingCostPerBird)} per bird sold and {fcfa(inp.unsoldCostPerBird)} per unsold bird.
            Costs so far ({fcfa(inp.totalBatchCost)}) are treated as spent, and revenue already earned ({fcfa(inp.revenueAlready)}) is included once. {priority === 'profit' ? 'Goal: highest total net profit, not highest price or revenue.' : 'Goal: sell the stock faster, even if profit is lower.'} {marketPrice ? '' : 'No market price entered.'}</div>
          <div className="flex gap-2"><button className={btnCls} onClick={() => save(ok.recommended)}>Approve {fcfa(ok.recommended.price)}</button><button className={btnGhost} onClick={() => save(null)}>Save analysis only</button></div></Card>
        <div className="grid gap-3 md:grid-cols-3">{cards.map(([t, o, d]) => o && <Card key={t} className="space-y-1 text-sm"><div className="font-semibold">{t}</div><div className="text-xs text-slate-500">{d}</div><div className="text-xl font-bold">{fcfa(o.price)}</div>
          <div>Sold {o.sold} / unsold {o.unsold} · profit {money(o.netProfit)} · margin {pct(o.marginPct)}</div>
          <div className="text-xs text-slate-500">Demand 20% lower: {money(sens(o)[0])}; 20% higher: {money(sens(o)[1])}</div>
          {!o.aboveBreakEven && <div className="text-xs font-semibold text-red-700">Loss: this price does not recover total costs.</div>}
          {ok.recommended.sellThrough < 0.5 && o.price === ok.scenarios.profitMax.price && <div className="text-xs text-amber-700">Only {Math.round(o.sellThrough * 100)}% of birds sell at this price.</div>}
          <button className={btnGhost} onClick={() => save(o)}>Approve this price</button></Card>)}</div>
        <Card className="h-80"><div className="mb-1 text-sm font-semibold">Price against expected profit</div><ResponsiveContainer width="100%" height="92%"><LineChart data={curve} margin={{ left: 10, right: 10 }}>
          <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="price" type="number" domain={['dataMin', 'dataMax']} tickFormatter={v => int(v)} /><YAxis yAxisId="l" tickFormatter={v => `${Math.round(v / 1000)}k`} /><YAxis yAxisId="r" orientation="right" />
          <Tooltip formatter={(v: number, n: string) => (n === 'Birds sold' ? int(v) : fcfa(v))} labelFormatter={v => `Price ${fcfa(Number(v))}`} /><Legend />
          <ReferenceLine yAxisId="l" y={0} stroke="#94a3b8" /><ReferenceLine yAxisId="l" x={ok.recommended.price} stroke="#047857" label="Recommended" />
          {marketPrice && <ReferenceLine yAxisId="l" x={marketPrice} stroke="#d97706" strokeDasharray="4 4" label="Market" />}
          <Line yAxisId="l" dataKey="profit" name="Net profit" stroke="#047857" dot={false} strokeWidth={2} /><Line yAxisId="r" dataKey="sold" name="Birds sold" stroke="#64748b" dot={false} /></LineChart></ResponsiveContainer></Card>
        <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Price', 'Birds sold', 'Unsold', 'Revenue (remaining birds)', 'Selling costs', 'Net profit (batch)', 'Margin', 'Status'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
          {ok.table.map(o => <tr key={o.price} className={`border-t ${o.price === ok.recommended.price ? 'bg-emerald-50' : ''}`}><td className="px-3 py-2 font-medium">{fcfa(o.price)}{marketPrice && Math.round(marketPrice) === o.price ? ' (market)' : ''}</td><td className="px-3 py-2">{o.sold}</td><td className="px-3 py-2">{o.unsold}</td>
            <td className="px-3 py-2">{fcfa(o.revenue)}</td><td className="px-3 py-2">{fcfa(o.sellingCosts)}</td><td className="px-3 py-2">{money(o.netProfit)}</td><td className="px-3 py-2">{pct(o.marginPct)}</td>
            <td className="px-3 py-2">{o.aboveBreakEven ? 'Covers costs' : <span className="text-red-700">Below break-even</span>}</td></tr>)}</tbody></table></Card></>}
      {byBatch.length > 0 && <Card className="p-0"><div className="px-3 py-2 text-sm font-semibold">Actual prices from your past sales</div><table className="w-full text-sm"><tbody>{byBatch.map(b => <tr key={b.code} className="border-t"><td className="px-3 py-2">{b.code}</td><td className="px-3 py-2">{int(b.birds)} birds</td><td className="px-3 py-2">average {fcfa(b.value / b.birds)}</td></tr>)}</tbody></table></Card>}
      {scns.length > 0 && <Card className="p-0"><div className="px-3 py-2 text-sm font-semibold">Saved analyses and approvals</div><table className="w-full text-sm"><tbody>{scns.map(s => <tr key={s.id} className="border-t"><td className="px-3 py-2">{new Date(s.created_at).toLocaleString()}</td>
        <td className="px-3 py-2">{s.approved_price ? `Approved ${fcfa(s.approved_price)}` : 'Analysis only'}</td></tr>)}</tbody></table></Card>}
    </div>);
}
