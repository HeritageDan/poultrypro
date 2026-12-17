import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { batchMetrics, comparisonInsights, comparisonTable, costStructureTable, customerPerformance, dailyReport, feedEfficiency, monthlyFinancial, mortalityAnalysis, priceOptimizationReport, Raw, salesPerformance, Table, weeklyReport } from '../lib/analytics';
import { TableView } from '../components/TableView';
import { Alert, Card, inputCls } from '../components/ui';

export function Comparison({ raw }: { raw: Raw }) {
  const m = useMemo(() => batchMetrics(raw), [raw]); const tbl = useMemo(() => comparisonTable(m), [m]); const ins = useMemo(() => comparisonInsights(m), [m]);
  const trend = [...m].sort((a, b) => a.batch.acquisition_date.localeCompare(b.batch.acquisition_date)).map(x => ({ code: x.batch.code, profit: x.report.financial.netProfit, roi: Math.round(x.report.financial.roiPct * 10) / 10 }));
  if (m.length === 0) return <Card><p className="text-sm">No batches to compare yet.</p></Card>;
  return (<div className="space-y-4">
    {ins.length > 0 ? <Card><div className="mb-1 text-sm font-semibold">Highlights</div><ul className="list-disc pl-5 text-sm">{ins.map(i => <li key={i}>{i}</li>)}</ul>
      <p className="mt-2 text-xs text-slate-500">Differences can come from season, breed, prices and luck as well as farming practices. Compare the cost structure and mortality columns below to look for patterns, and treat batches with unsold birds as provisional.</p></Card> :
      <Alert kind="info">Highlights appear once at least two batches have sales.</Alert>}
    <div className="grid gap-4 md:grid-cols-2"><Card className="h-64"><div className="mb-1 text-sm font-semibold">Net profit by batch (oldest to newest)</div><ResponsiveContainer width="100%" height="88%"><BarChart data={trend}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="code" /><YAxis /><Tooltip /><Bar dataKey="profit" name="Net profit (FCFA)" fill="#047857" /></BarChart></ResponsiveContainer></Card>
      <Card className="h-64"><div className="mb-1 text-sm font-semibold">Return on investment trend (%)</div><ResponsiveContainer width="100%" height="88%"><LineChart data={trend}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="code" /><YAxis /><Tooltip /><Legend /><Line dataKey="roi" name="ROI %" stroke="#d97706" strokeWidth={2} /></LineChart></ResponsiveContainer></Card></div>
    <TableView table={tbl} /><TableView table={costStructureTable(m)} /></div>);
}

const kinds = ['Daily production', 'Weekly production', 'Monthly financial performance', 'Feed efficiency', 'Mortality analysis', 'Sales performance', 'Customer performance', 'Price optimization history'] as const;
export function DataReports({ raw }: { raw: Raw }) {
  const [kind, setKind] = useState<(typeof kinds)[number]>(kinds[0]); const [f, setF] = useState({ batchId: '', from: '', to: '' });
  const table: Table = useMemo(() => { const m = batchMetrics(raw, f);
    switch (kind) { case 'Daily production': return dailyReport(raw, f); case 'Weekly production': return weeklyReport(raw, f); case 'Monthly financial performance': return monthlyFinancial(raw, f);
      case 'Feed efficiency': return feedEfficiency(m); case 'Mortality analysis': return mortalityAnalysis(raw, m); case 'Sales performance': return salesPerformance(m, raw);
      case 'Customer performance': return customerPerformance(raw, f); default: return priceOptimizationReport(raw, f); } }, [raw, kind, f]);
  return (<div className="space-y-3"><div className="no-print grid grid-cols-2 gap-3 md:grid-cols-4">
    <select className={inputCls} value={kind} onChange={e => setKind(e.target.value as (typeof kinds)[number])}>{kinds.map(x => <option key={x}>{x}</option>)}</select>
    <select className={inputCls} value={f.batchId} onChange={e => setF({ ...f, batchId: e.target.value })}><option value="">All batches</option>{raw.batches.map(b => <option key={b.id} value={b.id}>{b.code}</option>)}</select>
    <input type="date" className={inputCls} value={f.from} onChange={e => setF({ ...f, from: e.target.value })} aria-label="From date" /><input type="date" className={inputCls} value={f.to} onChange={e => setF({ ...f, to: e.target.value })} aria-label="To date" /></div>
    {['Feed efficiency', 'Mortality analysis', 'Sales performance'].includes(kind) && <p className="text-xs text-slate-500">This report covers whole batches; the date range does not apply.</p>}
    {kind === 'Customer performance' && <p className="text-xs text-slate-500">Covers all batches; only the date range applies.</p>}
    <TableView table={table} /></div>);
}
