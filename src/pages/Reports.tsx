import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { Batch } from '../lib/types';
import type { BatchReport, ReportInputs } from '../lib/finance';
import { generateReport } from '../lib/reports';
import { reportNotes, reportSections } from '../lib/reportRows';
import { fcfa, pct } from '../lib/format';
import { Alert, btnCls, btnGhost, Card, Stat } from '../components/ui';
import { useRaw } from '../lib/useRaw';
import { Comparison, DataReports } from './ReportsExtra';

function BatchReportTab() {
  const { farmId, farmName } = useAuth(); const [sp, setSp] = useSearchParams();
  const [batches, setBatches] = useState<Batch[]>([]); const [batchId, setBatchId] = useState(sp.get('batch') ?? '');
  const [rep, setRep] = useState<BatchReport | null>(null); const [saved, setSaved] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const batch = batches.find(b => b.id === batchId);

  useEffect(() => { supabase.from('batches').select('*').eq('farm_id', farmId).order('acquisition_date', { ascending: false })
    .then(({ data, error }) => { if (error) setErr(error.message); else { const b = (data ?? []) as Batch[]; setBatches(b); setBatchId(id => id || b[0]?.id || ''); } }); }, [farmId]);

  const load = useCallback(async () => {
    if (!batchId || !batch) return; setErr(null); setBusy(true); setRep(null); setSaved(null);
    try {
      if (batch.status === 'completed' || batch.status === 'archived') {
        const { data } = await supabase.from('batch_reports').select('snapshot,generated_at').eq('batch_id', batchId).order('generated_at', { ascending: false }).limit(1);
        const s = data?.[0] as { snapshot: { report: BatchReport }; generated_at: string } | undefined;
        if (s?.snapshot?.report) { setRep(s.snapshot.report); setSaved(s.generated_at); setBusy(false); return; }
      }
      setRep((await generateReport(batchId)).report);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }, [batchId, batch]);
  useEffect(() => { void load(); }, [load]);

  async function resave() {
    setBusy(true); setErr(null);
    try { const g = await generateReport(batchId); const { error } = await supabase.from('batch_reports').insert({ farm_id: farmId, batch_id: batchId, snapshot: { version: 1, report: g.report, inputs: g.inputs as ReportInputs } });
      if (error) throw new Error(error.message); await load(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  async function pdf() {
    if (!rep || !batch) return; const { buildReportPdf } = await import('../lib/reportPdf');
    buildReportPdf(rep, { farm: farmName, status: batch.status, generatedAt: (saved ? new Date(saved) : new Date()).toISOString().slice(0, 16).replace('T', ' ') }).save(`PoultryPro-${batch.code}-report.pdf`);
  }
  const f = rep?.financial; const live = batch && batch.status !== 'completed' && batch.status !== 'archived';

  return (
    <div className="space-y-4">
      {err && <Alert kind="error">{err}</Alert>}
      <div className="flex flex-wrap items-center gap-3 no-print">
        <select className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={batchId} onChange={e => { setBatchId(e.target.value); setSp({ batch: e.target.value }); }}>
          {batches.map(b => <option key={b.id} value={b.id}>{b.code} - {b.name} ({b.status})</option>)}</select>
        <button className={btnCls} disabled={!rep} onClick={pdf}>Download PDF</button><button className={btnGhost} disabled={!rep} onClick={() => window.print()}>Print</button>
        {!live && batch && <button className={btnGhost} disabled={busy} onClick={resave}>Recalculate and save a new version</button>}</div>
      {busy && <p className="text-sm text-slate-500">Calculating...</p>}
      {batches.length === 0 && <Card><p className="text-sm">Create a batch first. The end-of-batch report appears here.</p></Card>}
      {rep && f && batch && <div className="print-area space-y-4">
        <div><div className="text-lg font-semibold">Batch {batch.code} - {batch.name}</div>
          <div className="text-sm text-slate-500">{live ? 'Live preview (the batch is still open). The report is saved when you close the batch.' : saved ? `Saved report generated ${new Date(saved).toLocaleString()}` : 'Calculated from current data'}</div></div>
        {(rep.provisional || live) && <Alert kind="warn">Provisional: this report is not final until all birds are sold and the batch is closed.</Alert>}
        {rep.warnings.map(w => <Alert key={w} kind="warn">{w}</Alert>)}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Net profit" value={fcfa(f.netProfit)} /><Stat label="Net margin" value={pct(f.netMarginPct)} /><Stat label="ROI" value={pct(f.roiPct)} /><Stat label="Break-even price / bird" value={f.breakEvenPrice === null ? '-' : fcfa(f.breakEvenPrice)} /></div>
        {reportSections(rep).map(s => <Card key={s.title} className="p-0"><div className="rounded-t-xl bg-emerald-800 px-3 py-2 text-sm font-semibold text-white">{s.title}</div>
          <table className="w-full text-sm"><tbody>{s.rows.map(([a, b, t]) => <tr key={a} className="border-t"><td className={`px-3 py-2 ${t === 'bold' ? 'font-semibold' : ''}`}>{a}</td>
            <td className={`px-3 py-2 text-right ${t === 'bold' ? 'font-semibold' : ''} ${t === 'bad' ? 'text-red-700' : ''}`}>{b}</td></tr>)}</tbody></table></Card>)}
        <div className="space-y-1 text-xs text-slate-500">{reportNotes.map(n => <p key={n}>{n}</p>)}</div></div>}
    </div>);
}

export default function Reports() {
  const [tab, setTab] = useState<'batch' | 'compare' | 'data'>('batch'); const { raw, err } = useRaw();
  const tabs: [typeof tab, string][] = [['batch', 'Batch report'], ['compare', 'Comparison & trends'], ['data', 'Data reports & exports']];
  return (<div className="space-y-4"><h1 className="text-2xl font-bold">Reports</h1>
    <div className="no-print flex flex-wrap gap-2">{tabs.map(([t, l]) => <button key={t} onClick={() => setTab(t)} className={`rounded-lg px-4 py-1.5 text-sm ${tab === t ? 'bg-emerald-600 text-white' : 'border bg-white'}`}>{l}</button>)}</div>
    {tab === 'batch' ? <BatchReportTab /> : err ? <Alert kind="error">{err}</Alert> : !raw ? <p className="text-sm text-slate-500">Loading...</p> : tab === 'compare' ? <Comparison raw={raw} /> : <DataReports raw={raw} />}</div>);
}
