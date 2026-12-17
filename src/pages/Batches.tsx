import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { generateReport } from '../lib/reports';
import { useAuth } from '../lib/auth';
import type { Batch } from '../lib/types';
import { fcfa, int, num, today } from '../lib/format';
import { getFarmSnapshot, newUuid, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, btnGhost, Card, Field, inputCls } from '../components/ui';

const empty = { code: '', name: '', acquisition_date: today(), chicks_purchased: '', supplier: '', breed: '', start_avg_weight_g: '', cost_per_chick: '', housing_location: '', planned_days: '', target_weight_kg: '', expected_sale_date: '', status: 'active' };
const badge: Record<string, string> = { planned: 'bg-slate-100 text-slate-700', active: 'bg-emerald-100 text-emerald-800', completed: 'bg-sky-100 text-sky-800', archived: 'bg-slate-200 text-slate-500' };

export default function Batches() {
  const { farmId, role } = useAuth();
  const [rows, setRows] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState(empty);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  const load = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      setRows([...snap.batches].sort((a, b) => b.acquisition_date.localeCompare(a.acquisition_date)) as Batch[]);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
    setLoading(false);
  }, [farmId, role]);

  useEffect(() => {
    void load(true);
    return subscribeSync(() => void load(false));
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!farmId) return;
    setErr(null);
    if (num(form.chicks_purchased) < 1 || !Number.isInteger(num(form.chicks_purchased))) return setErr('Number of chicks must be a whole number of at least 1.');
    if (num(form.cost_per_chick) < 0 || form.cost_per_chick === '') return setErr('Enter the cost per chick (0 or more).');
    setBusy(true);
    try {
      await runMutation(farmId, role, `Create batch ${form.code.trim()}`, {
        type: 'create_batch',
        tempId: newUuid(),
        payload: { ...form, farm_id: farmId },
      });
      setForm(empty);
      setShow(false);
      await load(false);
    } catch (e) {
      const msg = (e as Error).message;
      setErr(msg.includes('23505') || msg.toLowerCase().includes('duplicate') ? 'A batch with this code already exists.' : msg);
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(b: Batch, status: Batch['status']) {
    if (!farmId) return;
    setErr(null);
    try {
      if (status === 'completed') {
        const g = await generateReport(b.id, farmId, role);
        const fin = g.report.financial;
        const notes = [
          g.report.production.remaining > 0 ? `${g.report.production.remaining} birds are still unsold` : '',
          fin.receivable > 0 ? `${fcfa(fin.receivable)} is still owed by customers` : '',
        ].filter(Boolean);
        if (
          !window.confirm(
            `Close batch ${b.code}? Net profit so far: ${fcfa(fin.netProfit)}.${notes.length ? ` Note: ${notes.join(' and ')}, so the report will be marked provisional.` : ''} The report is saved, and sales and daily entries stop.`,
          )
        )
          return;
        await runMutation(farmId, role, `Close batch ${b.code}`, {
          type: 'complete_batch',
          batchId: b.id,
          tempReportId: newUuid(),
          snapshot: { version: 1, report: g.report, inputs: g.inputs },
        });
        await load(false);
        return;
      }
      const msg =
        status === 'archived'
          ? `Archive batch ${b.code}? History is kept.`
          : status === 'active' && b.status === 'completed'
            ? `Reopen batch ${b.code}? Its saved reports are kept.`
            : '';
      if (msg && !window.confirm(msg)) return;
      await runMutation(farmId, role, `Set batch ${b.code} to ${status}`, {
        type: 'update_batch',
        id: b.id,
        patch: status === 'active' ? { status, completed_at: null } : { status },
      });
      await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const total = num(form.chicks_purchased) * num(form.cost_per_chick);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">Batches</h1><button className={btnCls} onClick={() => setShow(!show)}>{show ? 'Cancel' : 'New batch'}</button></div>
      {err && <Alert kind="error">{err}</Alert>}
      {show && <Card><form onSubmit={create} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Batch code *"><input className={inputCls} required value={form.code} onChange={set('code')} placeholder="B-2026-01" /></Field>
        <Field label="Batch name *"><input className={inputCls} required value={form.name} onChange={set('name')} /></Field>
        <Field label="Acquisition date *"><input type="date" className={inputCls} required value={form.acquisition_date} onChange={set('acquisition_date')} /></Field>
        <Field label="Chicks purchased *"><input type="number" min="1" step="1" className={inputCls} required value={form.chicks_purchased} onChange={set('chicks_purchased')} /></Field>
        <Field label="Cost per chick (FCFA) *"><input type="number" min="0" step="1" className={inputCls} required value={form.cost_per_chick} onChange={set('cost_per_chick')} /></Field>
        <Field label="Total acquisition cost"><div className="rounded-lg bg-slate-100 px-3 py-2 text-sm">{fcfa(total)}</div></Field>
        <Field label="Supplier"><input className={inputCls} value={form.supplier} onChange={set('supplier')} /></Field>
        <Field label="Breed / strain"><input className={inputCls} value={form.breed} onChange={set('breed')} /></Field>
        <Field label="Day-old avg weight (g)" hint="Needed for a measured FCR"><input type="number" min="0" step="0.1" className={inputCls} value={form.start_avg_weight_g} onChange={set('start_avg_weight_g')} /></Field>
        <Field label="Housing location"><input className={inputCls} value={form.housing_location} onChange={set('housing_location')} /></Field>
        <Field label="Planned duration (days)"><input type="number" min="1" className={inputCls} value={form.planned_days} onChange={set('planned_days')} /></Field>
        <Field label="Target market weight (kg)"><input type="number" min="0" step="0.01" className={inputCls} value={form.target_weight_kg} onChange={set('target_weight_kg')} /></Field>
        <Field label="Expected selling date"><input type="date" className={inputCls} value={form.expected_sale_date} onChange={set('expected_sale_date')} /></Field>
        <Field label="Status"><select className={inputCls} value={form.status} onChange={set('status')}><option value="planned">Planned</option><option value="active">Active</option></select></Field>
        <div className="flex items-end sm:col-span-2 lg:col-span-2"><button className={btnCls} disabled={busy}>{busy ? 'Saving...' : 'Create batch'}</button>
          <span className="ml-3 text-xs text-slate-500">The chick cost is also recorded as a "Chick purchases" expense.</span></div>
      </form></Card>}
      {loading ? <p className="text-sm text-slate-500">Loading...</p> : rows.length === 0 ? <Card><p className="text-sm text-slate-600">No batches yet. Create your first batch to start recording production.</p></Card> :
        <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>
          {['Code', 'Name', 'Acquired', 'Chicks', 'Chick cost', 'Status', ''].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
          {rows.map(b => <tr key={b.id} className="border-t"><td className="px-3 py-2 font-medium">{b.code}</td><td className="px-3 py-2">{b.name}</td><td className="px-3 py-2">{b.acquisition_date}</td>
            <td className="px-3 py-2">{int(b.chicks_purchased)}</td><td className="px-3 py-2">{fcfa(b.chicks_purchased * b.cost_per_chick)}</td>
            <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${badge[b.status]}`}>{b.status}</span></td>
            <td className="space-x-1 whitespace-nowrap px-3 py-2 text-right">
              {b.status === 'planned' && <button className={btnGhost} onClick={() => setStatus(b, 'active')}>Start</button>}
              {b.status === 'active' && <button className={btnGhost} onClick={() => setStatus(b, 'completed')}>Close</button>}
              {(b.status === 'completed' || b.status === 'archived') && <Link className={btnGhost} to={`/reports?batch=${b.id}`}>Report</Link>}
              {b.status === 'completed' && <button className={btnGhost} onClick={() => setStatus(b, 'active')}>Reopen</button>}
              {b.status === 'completed' && <button className={btnGhost} onClick={() => setStatus(b, 'archived')}>Archive</button>}</td></tr>)}
        </tbody></table></Card>}
    </div>);
}
