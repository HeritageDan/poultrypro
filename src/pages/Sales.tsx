import { Fragment, FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { fcfa, int, num, today } from '../lib/format';
import { activeWithdrawals, Treatment, validateSale } from '../lib/finance';
import { getFarmSnapshot, newUuid, offlineViews, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, btnGhost, Card, Field, inputCls, Stat } from '../components/ui';
import Customers from './Customers';

interface Bal { sale_id: string; customer_id: string | null; sale_date: string; status: 'reserved' | 'active' | 'cancelled'; sale_format: string; receipt_no: number; birds: number; gross: number; discount: number; extra_charges: number; total: number; paid: number; outstanding: number }
interface BB { batch_id: string; code: string; status: string; chicks_purchased: number; deaths: number; culls: number; sold: number; reserved: number; alive_unsold: number; available: number }
interface Cust { id: string; name: string }
interface CP { customer_id: string; sale_format: string; unit_price: number }
interface Line { batch_id: string; birds: string; weight: string; price: string }
const METHODS = ['Cash', 'Mobile money', 'Bank transfer', 'Other'];
const newLine = (): Line => ({ batch_id: '', birds: '', weight: '', price: '' });
const form0 = { customer_id: '', date: today(), format: 'live', kind: 'active', discount: '', extra: '', paid: '', method: METHODS[0] };

export default function Sales() {
  const [tab, setTab] = useState<'sales' | 'customers'>('sales');
  return (<div className="space-y-4"><h1 className="text-2xl font-bold">Sales & Customers</h1>
    <div className="flex gap-2">{(['sales', 'customers'] as const).map(t => <button key={t} onClick={() => setTab(t)} className={`rounded-lg px-4 py-1.5 text-sm ${tab === t ? 'bg-emerald-600 text-white' : 'bg-white border'}`}>{t === 'sales' ? 'Sales' : 'Customers'}</button>)}</div>
    {tab === 'sales' ? <SalesTab /> : <Customers />}</div>);
}

function SalesTab() {
  const { farmId, role } = useAuth();
  const [bal, setBal] = useState<Bal[]>([]);
  const [bb, setBb] = useState<BB[]>([]);
  const [cs, setCs] = useState<Cust[]>([]);
  const [cp, setCp] = useState<CP[]>([]);
  const [f, setF] = useState(form0);
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const [payFor, setPayFor] = useState<string | null>(null);
  const [pay, setPay] = useState({ amount: '', method: METHODS[0], date: today() });
  const [receipt, setReceipt] = useState<string | null>(null);
  const [treat, setTreat] = useState<Treatment[]>([]);
  const [ackWd, setAckWd] = useState(false);

  const load = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      setBal(offlineViews.saleBalances(snap).sort((a, b) => b.receipt_no - a.receipt_no).slice(0, 300));
      setBb(offlineViews.birdBalance(snap));
      setCs([...snap.customers].sort((a, b) => a.name.localeCompare(b.name)));
      setCp(snap.customer_prices);
      setTreat(snap.health_records.filter(r => r.kind === 'medication' && r.withdrawal_days !== null));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role]);

  useEffect(() => {
    void load(true);
    return subscribeSync(() => void load(false));
  }, [load]);

  const sellable = bb.filter(x => x.status === 'active'); const avail = Object.fromEntries(sellable.map(x => [x.batch_id, x.available]));
  const custName = (id: string | null) => cs.find(c => c.id === id)?.name ?? 'Walk-in';
  const agreed = (cust: string, fmt: string) => cp.find(p => p.customer_id === cust && p.sale_format === fmt)?.unit_price.toString() ?? '';
  const wd = [...new Set(lines.map(l => l.batch_id).filter(Boolean))].flatMap(id => activeWithdrawals(treat, id, today()).map(w => ({ ...w, code: bb.find(x => x.batch_id === id)?.code ?? '' })));
  const gross = lines.reduce((a, l) => a + num(l.birds) * num(l.price), 0); const total = gross - num(f.discount) + num(f.extra);

  function setCustomer(id: string, fmt = f.format) { setF({ ...f, customer_id: id, format: fmt }); const p = id ? agreed(id, fmt) : ''; if (p) setLines(ls => ls.map(l => l.price === '' ? { ...l, price: p } : l)); }
  const upLine = (i: number, k: keyof Line, v: string) => setLines(ls => ls.map((l, j) => j === i ? { ...l, [k]: v } : l));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!farmId) return;
    setErr(null);
    if (wd.length && !ackWd) return setErr('A medication withdrawal period is still running for a batch in this sale. Confirm below that it has been respected, or remove that batch.');
    const msg = validateSale(lines.map(l => ({ batchId: l.batch_id, birds: num(l.birds), unitPrice: num(l.price) })), avail, num(f.discount), num(f.extra), num(f.paid)); if (msg) return setErr(msg);
    setBusy(true);
    try {
      const res = await runMutation(farmId, role, `Record ${f.kind} (${lines.reduce((a, l) => a + num(l.birds), 0)} birds)`, {
        type: 'create_sale',
        tempId: newUuid(),
        payload: {
          farm_id: farmId,
          customer_id: f.customer_id,
          sale_date: f.date,
          status: f.kind,
          sale_format: f.format,
          discount: f.discount || '0',
          extra_charges: f.extra || '0',
          payment_method: f.method,
          paid: f.paid || '0',
          items: lines.map(l => ({ batch_id: l.batch_id, birds: num(l.birds), avg_weight_kg: l.weight, unit_price: num(l.price) })),
        },
      });
      setF(form0); setLines([newLine()]); setAckWd(false); setShow(false); await load(false); setReceipt(res.createdId ?? null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function doPay(id: string, outstanding: number) {
    if (!farmId) return;
    setErr(null); const amt = num(pay.amount);
    if (!(amt > 0) || !Number.isInteger(amt)) return setErr('Enter the payment in whole FCFA, above 0.'); if (amt > outstanding) return setErr(`The balance is only ${fcfa(outstanding)}.`);
    try {
      await runMutation(farmId, role, `Add payment (${fcfa(amt)})`, {
        type: 'insert_payment',
        row: { id: newUuid(), farm_id: farmId, sale_id: id, paid_on: pay.date, amount: amt, method: pay.method, notes: null },
      });
      setPayFor(null); setPay({ ...pay, amount: '' }); await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function cancel(b: Bal) {
    if (!farmId) return;
    const reason = window.prompt(`Cancel receipt #${b.receipt_no}? Enter the reason (required). Any payment received will be recorded as refunded.`);
    if (!reason) return;
    try {
      await runMutation(farmId, role, `Cancel receipt #${b.receipt_no}`, { type: 'cancel_sale', id: b.sale_id, reason });
      await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function confirmRes(b: Bal) {
    if (!farmId) return;
    try {
      await runMutation(farmId, role, `Confirm reservation #${b.receipt_no}`, { type: 'confirm_sale', id: b.sale_id });
      await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const act = bal.filter(x => x.status === 'active');
  const rec = act.reduce((a, x) => a + x.total, 0), col = act.reduce((a, x) => a + x.paid, 0);
  const view = bal.filter(x => filter === 'all' || x.status === filter);
  const stColor = { active: 'bg-emerald-100 text-emerald-800', reserved: 'bg-amber-100 text-amber-800', cancelled: 'bg-slate-200 text-slate-500' };

  return (
    <div className="space-y-4">
      {err && <Alert kind="error">{err}</Alert>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Recognized revenue" value={fcfa(rec)} /><Stat label="Cash collected" value={fcfa(col)} /><Stat label="Outstanding (credit)" value={fcfa(rec - col)} /><Stat label="Birds sold" value={int(act.reduce((a, x) => a + x.birds, 0))} /></div>
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Batch', 'Bought', 'Dead', 'Culled', 'Sold', 'Reserved', 'Alive, unsold', 'Available to sell'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {bb.map(x => <tr key={x.batch_id} className="border-t"><td className="px-3 py-2 font-medium">{x.code}</td><td className="px-3 py-2">{int(x.chicks_purchased)}</td><td className="px-3 py-2">{x.deaths}</td><td className="px-3 py-2">{x.culls}</td>
          <td className="px-3 py-2">{x.sold}</td><td className="px-3 py-2">{x.reserved}</td><td className="px-3 py-2">{x.alive_unsold}</td><td className="px-3 py-2 font-semibold">{x.available}</td></tr>)}</tbody></table></Card>
      <div className="flex items-center justify-between"><select className={`${inputCls} max-w-[12rem]`} value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All sales</option><option value="active">Active</option><option value="reserved">Reserved</option><option value="cancelled">Cancelled</option></select>
        <button className={btnCls} onClick={() => setShow(!show)}>{show ? 'Cancel' : 'New sale'}</button></div>
      {show && <Card><form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <div className="col-span-2"><Field label="Customer"><select className={inputCls} value={f.customer_id} onChange={e => setCustomer(e.target.value)}><option value="">Walk-in customer</option>{cs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field></div>
          <Field label="Date"><input type="date" className={inputCls} value={f.date} max={today()} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Format"><select className={inputCls} value={f.format} onChange={e => setCustomer(f.customer_id, e.target.value)}><option value="live">Live birds</option><option value="dressed">Dressed birds</option></select></Field>
          <Field label="Record as"><select className={inputCls} value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="active">Sale</option><option value="reserved">Reservation (order)</option></select></Field></div>
        {lines.map((l, i) => <div key={i} className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Field label="Batch"><select className={inputCls} value={l.batch_id} onChange={e => upLine(i, 'batch_id', e.target.value)}><option value="">Select...</option>{sellable.map(b => <option key={b.batch_id} value={b.batch_id}>{b.code} ({b.available} available)</option>)}</select></Field>
          <Field label="Birds"><input type="number" min="1" step="1" className={inputCls} value={l.birds} onChange={e => upLine(i, 'birds', e.target.value)} /></Field>
          <Field label="Avg weight (kg)"><input type="number" min="0" step="0.01" className={inputCls} value={l.weight} onChange={e => upLine(i, 'weight', e.target.value)} /></Field>
          <Field label="Price per bird (FCFA)"><input type="number" min="0" step="1" className={inputCls} value={l.price} onChange={e => upLine(i, 'price', e.target.value)} /></Field>
          <div className="flex items-end gap-2"><div className="py-2 text-sm font-medium">{fcfa(num(l.birds) * num(l.price))}</div>{lines.length > 1 && <button type="button" className={btnGhost} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>Remove</button>}</div></div>)}
        <button type="button" className={btnGhost} onClick={() => setLines([...lines, newLine()])}>Add another line</button>
        {wd.length > 0 && <Alert kind="error"><div className="font-semibold">Medication withdrawal period</div>{wd.map(w => <div key={w.code + w.product}>Batch {w.code}: {w.product}, withdrawal runs until {w.endsOn}. Birds should not be sold for meat before then. Check with your veterinarian and the product label.</div>)}
          <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={ackWd} onChange={e => setAckWd(e.target.checked)} />I have confirmed the withdrawal period has been respected for these birds.</label></Alert>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Field label="Discount (FCFA)"><input type="number" min="0" className={inputCls} value={f.discount} onChange={e => setF({ ...f, discount: e.target.value })} /></Field>
          <Field label="Transport / processing charge"><input type="number" min="0" className={inputCls} value={f.extra} onChange={e => setF({ ...f, extra: e.target.value })} /></Field>
          <Field label={f.kind === 'reserved' ? 'Deposit paid' : 'Amount paid now'} hint="Leave empty for a credit sale"><input type="number" min="0" className={inputCls} value={f.paid} onChange={e => setF({ ...f, paid: e.target.value })} /></Field>
          <Field label="Payment method"><select className={inputCls} value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>{METHODS.map(m => <option key={m}>{m}</option>)}</select></Field>
          <Field label="Sale total"><div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold">{fcfa(total)}</div></Field></div>
        {total > num(f.paid) && num(f.paid) >= 0 && <Alert kind="info">Balance of {fcfa(total - num(f.paid))} will be recorded as owed by the customer.</Alert>}
        <button className={btnCls} disabled={busy}>{busy ? 'Saving...' : f.kind === 'reserved' ? 'Save reservation' : 'Save sale'}</button></form></Card>}
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['#', 'Date', 'Customer', 'Format', 'Birds', 'Total', 'Paid', 'Balance', 'Status', ''].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {view.map(b => { const bal0 = b.status === 'cancelled' ? 0 : b.outstanding; return <Fragment key={b.sale_id}>
          <tr className="border-t"><td className="px-3 py-2">{b.receipt_no}</td><td className="px-3 py-2">{b.sale_date}</td><td className="px-3 py-2">{custName(b.customer_id)}</td><td className="px-3 py-2">{b.sale_format}</td><td className="px-3 py-2">{b.birds}</td>
            <td className="px-3 py-2">{fcfa(b.total)}</td><td className="px-3 py-2">{fcfa(b.paid)}</td><td className={`px-3 py-2 ${bal0 > 0 ? 'font-semibold text-red-700' : ''}`}>{fcfa(bal0)}</td>
            <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${stColor[b.status]}`}>{b.status}</span></td>
            <td className="space-x-1 whitespace-nowrap px-3 py-2 text-right"><button className={btnGhost} onClick={() => setReceipt(b.sale_id)}>Receipt</button>
              {b.status !== 'cancelled' && bal0 > 0 && <button className={btnGhost} onClick={() => { setPayFor(payFor === b.sale_id ? null : b.sale_id); setPay({ ...pay, amount: String(bal0) }); }}>Add payment</button>}
              {b.status === 'reserved' && <button className={btnGhost} onClick={() => confirmRes(b)}>Confirm sale</button>}
              {b.status !== 'cancelled' && <button className={btnGhost} onClick={() => cancel(b)}>Cancel</button>}</td></tr>
          {payFor === b.sale_id && <tr className="bg-slate-50"><td colSpan={10} className="px-3 py-2"><div className="flex flex-wrap items-end gap-3">
            <Field label="Amount (FCFA)"><input type="number" min="1" className={inputCls} value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} /></Field>
            <Field label="Method"><select className={inputCls} value={pay.method} onChange={e => setPay({ ...pay, method: e.target.value })}>{METHODS.map(m => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Date"><input type="date" className={inputCls} max={today()} value={pay.date} onChange={e => setPay({ ...pay, date: e.target.value })} /></Field>
            <button className={btnCls} onClick={() => doPay(b.sale_id, bal0)}>Save payment</button></div></td></tr>}</Fragment>; })}
        {view.length === 0 && <tr><td colSpan={10} className="px-3 py-4 text-slate-500">No sales yet.</td></tr>}</tbody></table></Card>
      {receipt && <Receipt saleId={receipt} onClose={() => setReceipt(null)} custName={custName} />}
    </div>);
}

interface RItem { birds: number; avg_weight_kg: number | null; unit_price: number; code: string | undefined }
interface RPay { id: string; paid_on: string; amount: number; method: string | null }
function Receipt({ saleId, onClose, custName }: { saleId: string; onClose: () => void; custName: (id: string | null) => string }) {
  const { farmId, farmName, role } = useAuth();
  const [b, setB] = useState<Bal | null>(null);
  const [items, setItems] = useState<RItem[]>([]);
  const [pays, setPays] = useState<RPay[]>([]);

  useEffect(() => {
    if (!farmId) return;
    void (async () => {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh: false });
      const sb = offlineViews.saleBalances(snap).find(x => x.sale_id === saleId) ?? null;
      const bMap = new Map(snap.batches.map(x => [x.id, x.code]));
      setB(sb);
      setItems(snap.sale_items.filter(i => i.sale_id === saleId).map(i => ({ birds: i.birds, avg_weight_kg: i.avg_weight_kg, unit_price: i.unit_price, code: bMap.get(i.batch_id) })));
      setPays(snap.payments.filter(p => p.sale_id === saleId).sort((x, y) => x.paid_on.localeCompare(y.paid_on)));
    })();
  }, [farmId, role, saleId]);

  if (!b) return null;
  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-black/40 p-4"><div className="print-area w-full max-w-md rounded-xl bg-white p-5 text-sm shadow-xl">
      <div className="text-center"><div className="text-lg font-bold">{farmName}</div><div>Receipt #{b.receipt_no}{b.status !== 'active' && ` (${b.status.toUpperCase()})`}</div><div className="text-slate-500">{b.sale_date}</div></div>
      <div className="mt-3">Customer: {custName(b.customer_id)} · {b.sale_format} birds</div>
      <table className="mt-2 w-full"><tbody>{items.map((i, k) => <tr key={k} className="border-t"><td className="py-1">{i.code}: {i.birds} × {fcfa(i.unit_price)}{i.avg_weight_kg ? ` (${i.avg_weight_kg} kg avg)` : ''}</td><td className="text-right">{fcfa(i.birds * i.unit_price)}</td></tr>)}
        {b.discount > 0 && <tr className="border-t"><td>Discount</td><td className="text-right">- {fcfa(b.discount)}</td></tr>}{b.extra_charges > 0 && <tr className="border-t"><td>Transport / processing</td><td className="text-right">{fcfa(b.extra_charges)}</td></tr>}
        <tr className="border-t font-bold"><td>Total</td><td className="text-right">{fcfa(b.total)}</td></tr></tbody></table>
      <div className="mt-2 text-xs">{pays.map(p => <div key={p.id} className="flex justify-between"><span>{p.paid_on} {p.method ?? ''}</span><span>{p.amount < 0 ? '- ' : ''}{fcfa(Math.abs(p.amount))}</span></div>)}</div>
      <div className="mt-2 flex justify-between border-t pt-2 font-semibold"><span>Paid</span><span>{fcfa(b.paid)}</span></div>
      <div className="flex justify-between font-semibold"><span>Balance due</span><span>{fcfa(b.status === 'cancelled' ? 0 : b.outstanding)}</span></div>
      <div className="no-print mt-4 flex gap-2"><button className={btnCls} onClick={() => window.print()}>Print / save as PDF</button><button className={btnGhost} onClick={onClose}>Close</button></div>
    </div></div>);
}
