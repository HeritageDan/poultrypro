import { Fragment, FormEvent, useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { Batch } from '../lib/types';
import { fcfa, num, today } from '../lib/format';
import { occurrences } from '../lib/finance';
import { checkOnline, getFarmSnapshot, newUuid, offlineViews, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, btnGhost, Card, Field, inputCls } from '../components/ui';

const CATS = ['Vaccines', 'Medication', 'Veterinary services', 'Vitamins and supplements', 'Bedding materials', 'Electricity', 'Water', 'Heating and brooding', 'Labour', 'Transportation', 'Packaging',
  'Housing and equipment', 'Equipment maintenance', 'Cleaning and disinfection', 'Other expenses'];
interface Exp { id: string; batch_id: string | null; expense_date: string; category: string; description: string | null; quantity: number | null; unit: string | null; unit_price: number | null; total_amount: number;
  cost_type: 'direct' | 'overhead' | 'capital'; useful_life_days: number | null; residual_value: number | null; supplier: string | null; payment_status: string; notes: string | null }
interface Cost { batch_id: string; code: string; direct_expenses: number; overhead: number; depreciation: number; feed_cost: number; inventory_cost: number; total_cost: number }
interface Audit { id: number; action: string; at: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }
const blank = { batch_id: '', expense_date: today(), category: 'Labour', description: '', quantity: '', unit: '', unit_price: '', total_amount: '', cost_type: 'direct', useful_life_days: '', residual_value: '', supplier: '', payment_status: 'paid', notes: '', repeat: 'none', until: today() };

export default function Expenses() {
  const { farmId, role } = useAuth();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [rows, setRows] = useState<Exp[]>([]);
  const [costs, setCosts] = useState<Cost[]>([]);
  const [fb, setFb] = useState('');
  const [fc, setFc] = useState('');
  const [f, setF] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<{ id: string; items: Audit[]; note?: string } | null>(null);
  const code = (id: string | null) => batches.find(b => b.id === id)?.code ?? 'Farm-wide';

  const load = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      setBatches([...snap.batches].sort((a, b) => b.acquisition_date.localeCompare(a.acquisition_date)) as Batch[]);
      setRows([...snap.expenses].sort((a, b) => b.expense_date.localeCompare(a.expense_date)).slice(0, 500) as Exp[]);
      setCosts(offlineViews.costSummary(snap, today()));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role]);

  useEffect(() => {
    void load(true);
    return subscribeSync(() => void load(false));
  }, [load]);

  function upd(k: keyof typeof blank, v: string) {
    setF(prev => {
      const n = { ...prev, [k]: v };
      if (k === 'category') n.cost_type = v === 'Housing and equipment' ? 'capital' : prev.cost_type === 'capital' ? 'direct' : prev.cost_type;
      if ((k === 'quantity' || k === 'unit_price') && n.quantity !== '' && n.unit_price !== '') n.total_amount = String(Math.round(num(n.quantity) * num(n.unit_price)));
      return n;
    });
  }

  function edit(x: Exp) {
    setEditing(x.id); setShow(true); setErr(null);
    setF({ ...blank, batch_id: x.batch_id ?? '', expense_date: x.expense_date, category: x.category, description: x.description ?? '', quantity: x.quantity?.toString() ?? '', unit: x.unit ?? '', unit_price: x.unit_price?.toString() ?? '',
      total_amount: String(x.total_amount), cost_type: x.cost_type, useful_life_days: x.useful_life_days?.toString() ?? '', residual_value: x.residual_value?.toString() ?? '', supplier: x.supplier ?? '', payment_status: x.payment_status, notes: x.notes ?? '' });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!farmId) return;
    setErr(null);
    const total = num(f.total_amount);
    if (!(total > 0) || !Number.isInteger(total)) return setErr('Enter a total amount in whole FCFA, greater than 0.');
    if (f.cost_type !== 'capital' && !f.batch_id) return setErr('Choose the batch this cost belongs to.');
    if (f.cost_type === 'capital' && !(num(f.useful_life_days) > 0)) return setErr('Capital items need a useful life in days, so the cost can be spread across batches.');
    if (f.cost_type === 'capital' && num(f.residual_value) >= total) return setErr('Residual value must be less than the purchase price.');
    const base = {
      farm_id: farmId,
      batch_id: f.batch_id || null,
      category: f.category,
      description: f.description || null,
      quantity: f.quantity === '' ? null : num(f.quantity),
      unit: f.unit || null,
      unit_price: f.unit_price === '' ? null : num(f.unit_price),
      total_amount: total,
      cost_type: f.cost_type as 'direct' | 'overhead' | 'capital',
      useful_life_days: f.cost_type === 'capital' ? num(f.useful_life_days) : null,
      residual_value: f.cost_type === 'capital' ? num(f.residual_value) : 0,
      supplier: f.supplier || null,
      payment_status: f.payment_status,
      notes: f.notes || null,
    };
    setBusy(true);
    try {
      if (editing) {
        await runMutation(farmId, role, `Update expense (${f.category})`, {
          type: 'update_expense',
          id: editing,
          patch: { ...base, expense_date: f.expense_date },
        });
      } else {
        const dates = f.repeat === 'none' ? [f.expense_date] : occurrences(f.expense_date, f.repeat as 'weekly' | 'monthly', f.until);
        if (!dates.length) { setBusy(false); return setErr('The "repeat until" date is before the start date.'); }
        await runMutation(farmId, role, `Add expense (${f.category}, ${fcfa(total)})`, {
          type: 'insert_expenses',
          rows: dates.map(d => ({ ...base, id: newUuid(), expense_date: d, recurring_rule: f.repeat === 'none' ? null : f.repeat })),
        });
      }
      setF(blank); setEditing(null); setShow(false); await load(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function del(x: Exp) {
    if (!farmId) return;
    if (!window.confirm(`Delete this ${fcfa(x.total_amount)} expense? The deletion is recorded in the audit trail.`)) return;
    try {
      await runMutation(farmId, role, `Delete expense (${x.category})`, { type: 'delete_expense', id: x.id });
      await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function history(id: string) {
    if (hist?.id === id) return setHist(null);
    if (!(await checkOnline())) {
      return setHist({ id, items: [], note: 'Audit history requires an internet connection.' });
    }
    const { data } = await supabase.from('audit_logs').select('id,action,at,old_data,new_data').eq('table_name', 'expenses').eq('row_id', id).order('at', { ascending: false });
    setHist({ id, items: (data ?? []) as Audit[] });
  }

  const changed = (a: Audit) => a.action === 'UPDATE' && a.old_data && a.new_data ? Object.keys(a.new_data).filter(k => k !== 'created_at' && JSON.stringify(a.old_data![k]) !== JSON.stringify(a.new_data![k])).map(k => `${k}: ${String(a.old_data![k] ?? '-')} → ${String(a.new_data![k] ?? '-')}`).join('; ') : a.action;
  const view = rows.filter(r => (!fb || r.batch_id === fb) && (!fc || r.category === fc));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">Expenses</h1><button className={btnCls} onClick={() => { setShow(!show); setEditing(null); setF(blank); }}>{show ? 'Cancel' : 'Add expense'}</button></div>
      {err && <Alert kind="error">{err}</Alert>}
      <Alert kind="info">Feed is costed from the Feed module and items tracked in Inventory are costed when used, so do not enter those here as well. Direct and overhead costs belong to a batch. Capital items (buildings, equipment) are spread over their useful life.</Alert>
      {costs.length > 0 && <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>
        {['Batch', 'Direct', 'Feed', 'Inventory used', 'Overhead', 'Depreciation', 'Total cost', 'Per chick'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {costs.map(c => <tr key={c.batch_id} className="border-t"><td className="px-3 py-2 font-medium">{c.code}</td><td className="px-3 py-2">{fcfa(c.direct_expenses)}</td><td className="px-3 py-2">{fcfa(c.feed_cost)}</td>
          <td className="px-3 py-2">{fcfa(c.inventory_cost)}</td><td className="px-3 py-2">{fcfa(c.overhead)}</td><td className="px-3 py-2">{fcfa(c.depreciation)}</td>
          <td className="px-3 py-2 font-semibold">{fcfa(c.total_cost)}</td><td className="px-3 py-2">{fcfa(c.total_cost / (batches.find(b => b.id === c.batch_id)?.chicks_purchased || 1))}</td></tr>)}</tbody></table></Card>}
      {show && <Card><form onSubmit={save} className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field label="Date"><input type="date" className={inputCls} value={f.expense_date} onChange={e => upd('expense_date', e.target.value)} required /></Field>
        <Field label="Category"><select className={inputCls} value={f.category} onChange={e => upd('category', e.target.value)}>{CATS.map(c => <option key={c}>{c}</option>)}{f.category === 'Chick purchases' && <option>Chick purchases</option>}</select></Field>
        <Field label="Cost type"><select className={inputCls} value={f.cost_type} onChange={e => upd('cost_type', e.target.value)}><option value="direct">Direct batch cost</option><option value="overhead">Allocated overhead</option><option value="capital">Capital (depreciated)</option></select></Field>
        <Field label={f.cost_type === 'capital' ? 'Batch (optional)' : 'Batch *'} hint={f.cost_type === 'capital' ? 'Leave empty to share across all batches' : undefined}><select className={inputCls} value={f.batch_id} onChange={e => upd('batch_id', e.target.value)}><option value="">{f.cost_type === 'capital' ? 'All batches' : 'Select...'}</option>{batches.map(b => <option key={b.id} value={b.id}>{b.code}</option>)}</select></Field>
        <div className="col-span-2"><Field label="Description"><input className={inputCls} value={f.description} onChange={e => upd('description', e.target.value)} /></Field></div>
        <Field label="Quantity"><input type="number" min="0" step="any" className={inputCls} value={f.quantity} onChange={e => upd('quantity', e.target.value)} /></Field>
        <Field label="Unit"><input className={inputCls} value={f.unit} onChange={e => upd('unit', e.target.value)} placeholder="bag, kg, day..." /></Field>
        <Field label="Unit price (FCFA)"><input type="number" min="0" className={inputCls} value={f.unit_price} onChange={e => upd('unit_price', e.target.value)} /></Field>
        <Field label="Total amount (FCFA) *"><input type="number" min="1" step="1" className={inputCls} value={f.total_amount} onChange={e => upd('total_amount', e.target.value)} required /></Field>
        {f.cost_type === 'capital' && <><Field label="Useful life (days) *"><input type="number" min="1" className={inputCls} value={f.useful_life_days} onChange={e => upd('useful_life_days', e.target.value)} /></Field>
          <Field label="Residual value (FCFA)"><input type="number" min="0" className={inputCls} value={f.residual_value} onChange={e => upd('residual_value', e.target.value)} /></Field></>}
        <Field label="Supplier / recipient"><input className={inputCls} value={f.supplier} onChange={e => upd('supplier', e.target.value)} /></Field>
        <Field label="Payment status"><select className={inputCls} value={f.payment_status} onChange={e => upd('payment_status', e.target.value)}><option value="paid">Paid</option><option value="partial">Partly paid</option><option value="unpaid">Unpaid</option></select></Field>
        {!editing && <><Field label="Repeat"><select className={inputCls} value={f.repeat} onChange={e => upd('repeat', e.target.value)}><option value="none">Does not repeat</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></Field>
          {f.repeat !== 'none' && <Field label="Repeat until" hint="Entries are created up to this date"><input type="date" max={today()} className={inputCls} value={f.until} onChange={e => upd('until', e.target.value)} /></Field>}</>}
        <div className="col-span-2"><Field label="Notes"><input className={inputCls} value={f.notes} onChange={e => upd('notes', e.target.value)} /></Field></div>
        <div className="col-span-2 md:col-span-4"><button className={btnCls} disabled={busy}>{busy ? 'Saving...' : editing ? 'Save changes' : 'Save expense'}</button></div>
      </form></Card>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <select className={inputCls} value={fb} onChange={e => setFb(e.target.value)}><option value="">All batches</option>{batches.map(b => <option key={b.id} value={b.id}>{b.code}</option>)}</select>
        <select className={inputCls} value={fc} onChange={e => setFc(e.target.value)}><option value="">All categories</option>{[...CATS, 'Chick purchases'].map(c => <option key={c}>{c}</option>)}</select>
        <div className="col-span-2 self-center text-sm text-slate-600">{view.length} entries, {fcfa(view.reduce((a, r) => a + r.total_amount, 0))} (capital items at purchase price)</div></div>
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>
        {['Date', 'Batch', 'Category', 'Description', 'Type', 'Amount', 'Payment', ''].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {view.map(r => <Fragment key={r.id}><tr className="border-t"><td className="px-3 py-2">{r.expense_date}</td><td className="px-3 py-2">{code(r.batch_id)}</td><td className="px-3 py-2">{r.category}</td><td className="px-3 py-2">{r.description}</td>
          <td className="px-3 py-2">{r.cost_type}</td><td className="px-3 py-2">{fcfa(r.total_amount)}</td><td className="px-3 py-2">{r.payment_status}</td>
          <td className="space-x-1 whitespace-nowrap px-3 py-2 text-right"><button className={btnGhost} onClick={() => edit(r)}>Edit</button><button className={btnGhost} onClick={() => history(r.id)}>History</button>
            {r.category !== 'Chick purchases' && <button className={btnGhost} onClick={() => del(r)}>Delete</button>}</td></tr>
          {hist?.id === r.id && <tr className="bg-slate-50"><td colSpan={8} className="px-3 py-2 text-xs">{hist.note ? hist.note : hist.items.length === 0 ? 'No history available (audit history is visible to owners and managers).' :
            hist.items.map(a => <div key={a.id}>{new Date(a.at).toLocaleString()} - {changed(a)}</div>)}</td></tr>}</Fragment>)}
        {view.length === 0 && <tr><td colSpan={8} className="px-3 py-4 text-slate-500">No expenses found.</td></tr>}</tbody></table></Card>
    </div>);
}
