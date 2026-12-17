import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import type { Batch } from '../lib/types';
import { activeWithdrawals, dueStatus, DueStatus, vaccineDueDate, withdrawalEnd } from '../lib/finance';
import { fcfa, num, today } from '../lib/format';
import { getFarmSnapshot, newUuid, OfflineOp, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, btnGhost, Card, Field, inputCls } from '../components/ui';

interface Sch { id: string; batch_id: string; vaccine: string; due_day: number; done_on: string | null; notes: string | null }
interface Rec { id: string; batch_id: string; record_date: string; kind: string; description: string | null; product: string | null; withdrawal_days: number | null; cost: number; vet_name: string | null; notes: string | null }
const KINDS: [string, string][] = [['vaccination', 'Vaccination'], ['medication', 'Medication'], ['disease', 'Disease observation'], ['vet_visit', 'Veterinary consultation'], ['biosecurity', 'Biosecurity activity']];
const kindLabel = (k: string) => KINDS.find(x => x[0] === k)?.[1] ?? k;
const badge: Record<DueStatus, [string, string]> = { done: ['Done', 'bg-emerald-100 text-emerald-800'], overdue: ['Overdue', 'bg-red-100 text-red-800'], due_today: ['Due today', 'bg-amber-100 text-amber-800'], due_soon: ['Due soon', 'bg-amber-100 text-amber-800'], upcoming: ['Upcoming', 'bg-slate-100 text-slate-700'] };
const blank = { record_date: today(), kind: 'vaccination', description: '', product: '', withdrawal_days: '', cost: '', vet_name: '', notes: '', as_expense: true };

export default function Health() {
  const { farmId, role, reminderDays } = useAuth();
  const [tab, setTab] = useState<'schedule' | 'records'>('schedule');
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState('');
  const [sch, setSch] = useState<Sch[]>([]);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [nv, setNv] = useState({ vaccine: '', due_day: '' });
  const [done, setDone] = useState<{ id: string; date: string; cost: string; exp: boolean } | null>(null);
  const [copyFrom, setCopyFrom] = useState('');
  const [f, setF] = useState(blank);
  const [kindFilter, setKindFilter] = useState('');
  const batch = batches.find(b => b.id === batchId);

  const load = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      const bs = snap.batches
        .filter(x => x.status !== 'archived')
        .sort((a, b) => b.acquisition_date.localeCompare(a.acquisition_date)) as Batch[];
      setBatches(bs);
      setSch([...snap.vaccination_schedules].sort((a, b) => a.due_day - b.due_day));
      setRecs([...snap.health_records].sort((a, b) => b.record_date.localeCompare(a.record_date)).slice(0, 500));
      setBatchId(id => id || bs.find(x => x.status === 'active')?.id || bs[0]?.id || '');
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role]);

  useEffect(() => {
    void load(true);
    return subscribeSync(() => void load(false));
  }, [load]);

  async function run(label: string, op: OfflineOp, msg?: string) {
    if (!farmId) return false;
    setErr(null); setNote(null);
    try {
      await runMutation(farmId, role, label, op);
      if (msg) setNote(msg);
      await load(false);
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    }
  }

  const mine = sch.filter(x => x.batch_id === batchId);
  const addItem = (e: FormEvent) => {
    e.preventDefault();
    if (!farmId || !batchId) return;
    const d = num(nv.due_day);
    if (!nv.vaccine.trim() || !Number.isInteger(d) || d < 0) return setErr('Enter the vaccine name and the age in days when it is due (0 or more).');
    void run(`Schedule vaccine ${nv.vaccine.trim()}`, {
      type: 'insert_vaccine_schedule',
      row: { id: newUuid(), farm_id: farmId, batch_id: batchId, vaccine: nv.vaccine.trim(), due_day: d, done_on: null, notes: null },
    }).then(ok => ok && setNv({ vaccine: '', due_day: '' }));
  };

  const markDone = () => {
    if (!done) return;
    void run(
      `Complete vaccination`,
      {
        type: 'complete_vaccination',
        id: done.id,
        date: done.date,
        cost: Math.round(num(done.cost)),
        asExpense: done.exp && num(done.cost) > 0,
        tempHealthId: newUuid(),
      },
      'Vaccination recorded.',
    ).then(ok => ok && setDone(null));
  };

  const addRec = (e: FormEvent) => {
    e.preventDefault();
    if (!batchId) return setErr('Choose a batch.');
    if (f.kind === 'medication' && f.withdrawal_days === '') return setErr('Enter the withdrawal period in days from the product label or your veterinarian (0 if none).');
    void run(
      `Add ${f.kind} record`,
      {
        type: 'add_health_record',
        tempId: newUuid(),
        payload: {
          batch_id: batchId,
          record_date: f.record_date,
          kind: f.kind,
          description: f.description,
          product: f.product,
          withdrawal_days: f.kind === 'medication' ? f.withdrawal_days : '',
          cost: f.cost || '0',
          vet_name: f.vet_name,
          notes: f.notes,
          as_expense: f.as_expense,
        },
      },
      'Record saved.',
    ).then(ok => ok && setF({ ...blank, kind: f.kind }));
  };

  const copySchedule = () => {
    if (!copyFrom || !batchId) return;
    const count = sch.filter(s => s.batch_id === copyFrom).length;
    void run(
      `Copy vaccination schedule`,
      { type: 'copy_vaccination_schedule', fromBatchId: copyFrom, toBatchId: batchId, tempIds: Array.from({ length: count }, () => newUuid()) },
      'Schedule copied.',
    );
  };

  const wd = batches.filter(b => b.status === 'active').flatMap(b => activeWithdrawals(recs.filter(r => r.kind === 'medication'), b.id, today()).map(w => ({ ...w, code: b.code })));
  const code = (id: string) => batches.find(b => b.id === id)?.code ?? '';
  const others = batches.filter(b => b.id !== batchId && sch.some(s => s.batch_id === b.id));

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Health & Vaccination</h1>
      <Alert kind="info">PoultryPro records health activities and reminds you of the dates you set. It never recommends medicines or doses. Follow your veterinarian's advice and the product label.</Alert>
      {err && <Alert kind="error">{err}</Alert>}{note && <Alert kind="info">{note}</Alert>}
      {wd.map(w => <Alert key={w.code + w.product} kind="warn">Batch {w.code}: withdrawal period for {w.product} runs until {w.endsOn}. Do not sell these birds for meat before then.</Alert>)}
      <div className="flex flex-wrap items-center gap-2">{(['schedule', 'records'] as const).map(t => <button key={t} onClick={() => setTab(t)} className={`rounded-lg px-4 py-1.5 text-sm ${tab === t ? 'bg-emerald-600 text-white' : 'border bg-white'}`}>{t === 'schedule' ? 'Vaccination schedule' : 'Health records'}</button>)}
        <select className={`${inputCls} max-w-xs`} value={batchId} onChange={e => setBatchId(e.target.value)}>{batches.map(b => <option key={b.id} value={b.id}>{b.code} - {b.name} ({b.status})</option>)}</select></div>
      {batches.length === 0 && <Card><p className="text-sm">Create a batch first.</p></Card>}
      {tab === 'schedule' && batch && <>
        <Card><form onSubmit={addItem} className="flex flex-wrap items-end gap-3"><Field label="Vaccine (as set by your veterinarian)"><input className={inputCls} value={nv.vaccine} onChange={e => setNv({ ...nv, vaccine: e.target.value })} /></Field>
          <Field label="Due at age (days)" hint={`Reminders start ${reminderDays} days before (change in Settings)`}><input type="number" min="0" className={`${inputCls} w-32`} value={nv.due_day} onChange={e => setNv({ ...nv, due_day: e.target.value })} /></Field>
          <button className={btnCls}>Add to schedule</button>
          {others.length > 0 && <div className="ml-auto flex items-end gap-2"><Field label="Copy schedule from"><select className={inputCls} value={copyFrom} onChange={e => setCopyFrom(e.target.value)}><option value="">Select batch...</option>{others.map(b => <option key={b.id} value={b.id}>{b.code}</option>)}</select></Field>
            <button type="button" className={btnGhost} disabled={!copyFrom} onClick={copySchedule}>Copy</button></div>}</form></Card>
        <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Vaccine', 'Age (days)', 'Due date', 'Status', ''].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
          {mine.map(x => { const due = vaccineDueDate(batch.acquisition_date, x.due_day), st = dueStatus(due, x.done_on, today(), reminderDays); return <tr key={x.id} className="border-t"><td className="px-3 py-2 font-medium">{x.vaccine}</td><td className="px-3 py-2">{x.due_day}</td><td className="px-3 py-2">{due}</td>
            <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${badge[st][1]}`}>{badge[st][0]}{x.done_on ? ` ${x.done_on}` : ''}</span></td>
            <td className="space-x-1 whitespace-nowrap px-3 py-2 text-right">{!x.done_on && <button className={btnGhost} onClick={() => setDone({ id: x.id, date: today(), cost: '', exp: true })}>Mark done</button>}
              {!x.done_on && <button className={btnGhost} onClick={() => window.confirm('Remove this item from the schedule?') && void run('Remove scheduled vaccine', { type: 'delete_vaccine_schedule', id: x.id })}>Remove</button>}</td></tr>; })}
          {mine.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-slate-500">No vaccinations scheduled for this batch. Add the schedule your veterinarian approved.</td></tr>}</tbody></table></Card>
        {done && <Card className="flex flex-wrap items-end gap-3"><Field label="Date given"><input type="date" max={today()} className={inputCls} value={done.date} onChange={e => setDone({ ...done, date: e.target.value })} /></Field>
          <Field label="Cost (FCFA, optional)"><input type="number" min="0" className={inputCls} value={done.cost} onChange={e => setDone({ ...done, cost: e.target.value })} /></Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={done.exp} onChange={e => setDone({ ...done, exp: e.target.checked })} />Add cost to batch expenses</label>
          <button className={btnCls} onClick={markDone}>Save</button><button className={btnGhost} onClick={() => setDone(null)}>Cancel</button></Card>}</>}
      {tab === 'records' && batch && <>
        <Card><form onSubmit={addRec} className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Type"><select className={inputCls} value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Date"><input type="date" max={today()} className={inputCls} value={f.record_date} onChange={e => setF({ ...f, record_date: e.target.value })} /></Field>
          <div className="col-span-2"><Field label="Description"><input className={inputCls} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field></div>
          {(f.kind === 'medication' || f.kind === 'vaccination') && <Field label="Product name"><input className={inputCls} value={f.product} onChange={e => setF({ ...f, product: e.target.value })} /></Field>}
          {f.kind === 'medication' && <Field label="Withdrawal period (days) *" hint="From the label or your vet. 0 if none."><input type="number" min="0" className={inputCls} value={f.withdrawal_days} onChange={e => setF({ ...f, withdrawal_days: e.target.value })} /></Field>}
          {['vet_visit', 'medication', 'disease'].includes(f.kind) && <Field label="Veterinarian"><input className={inputCls} value={f.vet_name} onChange={e => setF({ ...f, vet_name: e.target.value })} /></Field>}
          <Field label="Cost (FCFA)"><input type="number" min="0" className={inputCls} value={f.cost} onChange={e => setF({ ...f, cost: e.target.value })} /></Field>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={f.as_expense} onChange={e => setF({ ...f, as_expense: e.target.checked })} />Add cost to batch expenses</label>
          <div className="col-span-2"><Field label="Notes"><input className={inputCls} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Field></div>
          <div className="col-span-2 md:col-span-4"><button className={btnCls}>Save record</button><span className="ml-3 text-xs text-slate-500">Untick "Add cost" if you track this item in Inventory, so the cost is not counted twice.</span></div></form></Card>
        <select className={`${inputCls} max-w-xs`} value={kindFilter} onChange={e => setKindFilter(e.target.value)}><option value="">All types</option>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Date', 'Batch', 'Type', 'Details', 'Withdrawal ends', 'Cost', 'Vet', ''].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
          {recs.filter(r => r.batch_id === batchId && (!kindFilter || r.kind === kindFilter)).map(r => { const end = r.withdrawal_days ? withdrawalEnd(r.record_date, r.withdrawal_days) : null; return <tr key={r.id} className="border-t"><td className="px-3 py-2">{r.record_date}</td><td className="px-3 py-2">{code(r.batch_id)}</td><td className="px-3 py-2">{kindLabel(r.kind)}</td>
            <td className="px-3 py-2">{r.description}{r.product && r.product !== r.description ? ` (${r.product})` : ''}{r.notes && <div className="text-xs text-slate-500">{r.notes}</div>}</td><td className={`px-3 py-2 ${end && end >= today() ? 'font-semibold text-red-700' : ''}`}>{end ?? '-'}</td>
            <td className="px-3 py-2">{r.cost ? fcfa(r.cost) : '-'}</td><td className="px-3 py-2">{r.vet_name}</td><td className="px-3 py-2 text-right"><button className={btnGhost} onClick={() => window.confirm('Delete this record? Any expense created from it stays in Expenses.') && void run('Delete health record', { type: 'delete_health_record', id: r.id })}>Delete</button></td></tr>; })}
          {recs.filter(r => r.batch_id === batchId).length === 0 && <tr><td colSpan={8} className="px-3 py-4 text-slate-500">No health records for this batch.</td></tr>}</tbody></table></Card></>}
    </div>);
}
