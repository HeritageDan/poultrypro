import { ReactNode, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { batchMetrics, expenditureBreakdown, feedSeries, kpis, mortalitySeries, revenueCostSeries } from '../lib/analytics';
import { useRaw } from '../lib/useRaw';
import { fcfa, int, pct } from '../lib/format';
import { Alert, btnGhost, Card, inputCls, Stat } from '../components/ui';

const Chart = ({ title, empty, children }: { title: string; empty: boolean; children: ReactNode }) => (
  <Card className="h-72"><div className="mb-1 text-sm font-semibold">{title}</div>{empty ? <p className="pt-8 text-center text-sm text-slate-500">No data for these filters yet.</p> : <ResponsiveContainer width="100%" height="88%">{children as never}</ResponsiveContainer>}</Card>);
const k = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(v));

export default function Dashboard() {
  const { raw, err } = useRaw(); const [f, setF] = useState({ batchId: '', from: '', to: '' });
  const m = useMemo(() => (raw ? batchMetrics(raw, f) : []), [raw, f]); const s = useMemo(() => (raw ? kpis(m, raw) : null), [raw, m]);
  const mort = useMemo(() => (raw ? mortalitySeries(raw, f) : []), [raw, f]), feed = useMemo(() => (raw ? feedSeries(raw, f) : []), [raw, f]), rc = useMemo(() => (raw ? revenueCostSeries(raw, f) : []), [raw, f]);
  const exp = useMemo(() => expenditureBreakdown(m), [m]);
  const perBatch = m.map(x => ({ code: x.batch.code, profit: x.report.financial.netProfit, cost: Math.round(x.report.financial.costPerSurvivingBird ?? 0), price: Math.round(x.report.financial.avgRevenuePerBird ?? 0) }));
  if (err) return <Alert kind="error">{err}</Alert>; if (!raw || !s) return <p className="text-sm text-slate-500">Loading...</p>;
  const cards: [string, string][] = [['Active batches', int(s.activeBatches)], ['Chicks purchased', int(s.chicks)], ['Live birds now', int(s.liveBirds)], ['Cumulative mortality', pct(s.mortalityPct)], ['Feed consumed', `${int(s.feedKg)} kg`],
    ['Production expenditure', fcfa(s.cost)], ['Sales revenue', fcfa(s.revenue)], ['Outstanding payments', fcfa(s.receivable)], ['Net profit / loss', fcfa(s.net)], ['Cost per surviving bird', s.costPerSurvivor === null ? '-' : fcfa(s.costPerSurvivor)], ['Average selling price', s.avgPrice === null ? '-' : fcfa(s.avgPrice)]];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Dashboard</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <select className={inputCls} value={f.batchId} onChange={e => setF({ ...f, batchId: e.target.value })}><option value="">All batches</option>{raw.batches.map(b => <option key={b.id} value={b.id}>{b.code} - {b.name}</option>)}</select>
        <input type="date" className={inputCls} value={f.from} onChange={e => setF({ ...f, from: e.target.value })} aria-label="From date" /><input type="date" className={inputCls} value={f.to} onChange={e => setF({ ...f, to: e.target.value })} aria-label="To date" />
        <button className={btnGhost} onClick={() => setF({ batchId: '', from: '', to: '' })}>Reset filters</button></div>
      <p className="text-xs text-slate-500">The batch filter changes everything. The date range applies to the charts; the cards always show whole batches. Profit is provisional while birds remain unsold.</p>
      {raw.batches.length === 0 && <Alert kind="info">No batches yet. Create a batch to see your farm's performance here.</Alert>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{cards.map(([l, v]) => <Stat key={l} label={l} value={v} />)}</div>
      <div className="grid gap-4 md:grid-cols-2">
        <Chart title="Daily mortality trend (%)" empty={!mort.length}><LineChart data={mort}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis /><Tooltip /><Line dataKey="mortality" name="Mortality %" stroke="#b91c1c" dot={false} strokeWidth={2} /></LineChart></Chart>
        <Chart title="Feed consumption (kg per day)" empty={!feed.length}><LineChart data={feed}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis /><Tooltip /><Line dataKey="feedKg" name="Feed kg" stroke="#047857" dot={false} strokeWidth={2} /></LineChart></Chart>
        <Chart title="Production expenditure breakdown" empty={!exp.length}><BarChart data={exp} layout="vertical" margin={{ left: 20 }}><CartesianGrid strokeDasharray="3 3" /><XAxis type="number" tickFormatter={k} /><YAxis type="category" dataKey="name" width={110} /><Tooltip formatter={(v: number) => fcfa(v)} /><Bar dataKey="value" fill="#047857" /></BarChart></Chart>
        <Chart title="Revenue vs costs by week (costs exclude depreciation)" empty={!rc.length}><BarChart data={rc}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="week" /><YAxis tickFormatter={k} /><Tooltip formatter={(v: number) => fcfa(v)} /><Legend /><Bar dataKey="revenue" name="Revenue" fill="#047857" /><Bar dataKey="cost" name="Costs" fill="#d97706" /></BarChart></Chart>
        <Chart title="Net profit by batch" empty={!perBatch.length}><BarChart data={perBatch}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="code" /><YAxis tickFormatter={k} /><Tooltip formatter={(v: number) => fcfa(v)} /><Bar dataKey="profit" name="Net profit">{perBatch.map(p => <Cell key={p.code} fill={p.profit >= 0 ? '#047857' : '#b91c1c'} />)}</Bar></BarChart></Chart>
        <Chart title="Batch comparison: cost vs selling price per bird" empty={!perBatch.length}><BarChart data={perBatch}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="code" /><YAxis tickFormatter={k} /><Tooltip formatter={(v: number) => fcfa(v)} /><Legend /><Bar dataKey="cost" name="Cost per surviving bird" fill="#d97706" /><Bar dataKey="price" name="Average selling price" fill="#047857" /></BarChart></Chart>
      </div>
    </div>);
}
