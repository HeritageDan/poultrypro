import { Fragment, FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import { fcfa, int, num } from '../lib/format';
import { getFarmSnapshot, newUuid, offlineViews, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, btnGhost, Card, Field, inputCls } from '../components/ui';

interface Cust { id: string; name: string; phone: string | null; customer_type: string | null; location: string | null }
interface Bal { sale_id: string; customer_id: string | null; sale_date: string; status: string; receipt_no: number; birds: number; total: number; outstanding: number }
interface CP { customer_id: string; sale_format: 'live' | 'dressed'; unit_price: number }
const TYPES = ['Individual', 'Restaurant', 'Retailer', 'Wholesaler', 'Market trader', 'Other'];
const blank = { name: '', phone: '', customer_type: TYPES[0], location: '' };

export default function Customers() {
  const { farmId, role } = useAuth();
  const [cs, setCs] = useState<Cust[]>([]);
  const [bal, setBal] = useState<Bal[]>([]);
  const [cp, setCp] = useState<CP[]>([]);
  const [f, setF] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [price, setPrice] = useState({ live: '', dressed: '' });
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');

  const load = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      setCs([...snap.customers].sort((a, b) => a.name.localeCompare(b.name)));
      setBal(offlineViews.saleBalances(snap).sort((a, b) => b.sale_date.localeCompare(a.sale_date)));
      setCp(snap.customer_prices);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role]);

  useEffect(() => {
    void load(true);
    return subscribeSync(() => void load(false));
  }, [load]);

  const sum = useMemo(() => Object.fromEntries(cs.map(c => { const s = bal.filter(x => x.customer_id === c.id && x.status === 'active');
    return [c.id, { n: s.length, birds: s.reduce((a, x) => a + x.birds, 0), total: s.reduce((a, x) => a + x.total, 0), owed: s.reduce((a, x) => a + x.outstanding, 0), last: s[0]?.sale_date ?? '-' }]; })), [cs, bal]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!farmId) return;
    setErr(null);
    const row = { farm_id: farmId, name: f.name.trim(), phone: f.phone.trim() || null, customer_type: f.customer_type, location: f.location.trim() || null };
    try {
      if (editing) {
        await runMutation(farmId, role, `Update customer ${row.name}`, { type: 'update_customer', id: editing, patch: row });
      } else {
        await runMutation(farmId, role, `Add customer ${row.name}`, { type: 'insert_customer', row: { ...row, id: newUuid() } });
      }
      setF(blank); setEditing(null); await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  function toggle(c: Cust) { if (open === c.id) return setOpen(null); setOpen(c.id);
    setPrice({ live: cp.find(p => p.customer_id === c.id && p.sale_format === 'live')?.unit_price.toString() ?? '', dressed: cp.find(p => p.customer_id === c.id && p.sale_format === 'dressed')?.unit_price.toString() ?? '' }); }

  async function savePrices(id: string) {
    if (!farmId) return;
    setErr(null);
    const rows = (['live', 'dressed'] as const)
      .filter(k => price[k] !== '')
      .map(k => ({ id: newUuid(), farm_id: farmId, customer_id: id, sale_format: k, unit_price: Math.round(num(price[k])) }));
    if (rows.some(r => r.unit_price < 0)) return setErr('Prices cannot be negative.');
    if (rows.length) {
      try {
        await runMutation(farmId, role, `Save agreed customer prices`, { type: 'upsert_customer_prices', rows });
      } catch (e) {
        return setErr((e as Error).message);
      }
    }
    await load(false);
  }
  const view = cs.filter(c => c.name.toLowerCase().includes(q.toLowerCase()) || (c.phone ?? '').includes(q));

  return (
    <div className="space-y-4">
      {err && <Alert kind="error">{err}</Alert>}
      <Card><form onSubmit={save} className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Field label="Name *"><input className={inputCls} required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Telephone"><input className={inputCls} value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Type"><select className={inputCls} value={f.customer_type} onChange={e => setF({ ...f, customer_type: e.target.value })}>{TYPES.map(t => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Location"><input className={inputCls} value={f.location} onChange={e => setF({ ...f, location: e.target.value })} /></Field>
        <div className="flex items-end gap-2"><button className={btnCls}>{editing ? 'Save' : 'Add customer'}</button>{editing && <button type="button" className={btnGhost} onClick={() => { setEditing(null); setF(blank); }}>Cancel</button>}</div>
      </form></Card>
      <input className={inputCls} placeholder="Search by name or phone" value={q} onChange={e => setQ(e.target.value)} />
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>
        {['Customer', 'Type', 'Location', 'Sales', 'Birds bought', 'Total bought', 'Owes', 'Last purchase', ''].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {view.map(c => { const s = sum[c.id]; return <Fragment key={c.id}>
          <tr className="border-t"><td className="px-3 py-2 font-medium">{c.name}<div className="text-xs font-normal text-slate-500">{c.phone}</div></td><td className="px-3 py-2">{c.customer_type}</td><td className="px-3 py-2">{c.location}</td>
            <td className="px-3 py-2">{s.n}</td><td className="px-3 py-2">{int(s.birds)}</td><td className="px-3 py-2">{fcfa(s.total)}</td><td className={`px-3 py-2 ${s.owed > 0 ? 'font-semibold text-red-700' : ''}`}>{fcfa(s.owed)}</td><td className="px-3 py-2">{s.last}</td>
            <td className="space-x-1 whitespace-nowrap px-3 py-2 text-right"><button className={btnGhost} onClick={() => { setEditing(c.id); setF({ name: c.name, phone: c.phone ?? '', customer_type: c.customer_type ?? TYPES[0], location: c.location ?? '' }); }}>Edit</button>
              <button className={btnGhost} onClick={() => toggle(c)}>Prices & history</button></td></tr>
          {open === c.id && <tr className="bg-slate-50"><td colSpan={9} className="space-y-3 px-3 py-3">
            <div className="flex flex-wrap items-end gap-3"><Field label="Agreed price, live bird (FCFA)"><input type="number" min="0" className={inputCls} value={price.live} onChange={e => setPrice({ ...price, live: e.target.value })} /></Field>
              <Field label="Agreed price, dressed bird (FCFA)"><input type="number" min="0" className={inputCls} value={price.dressed} onChange={e => setPrice({ ...price, dressed: e.target.value })} /></Field>
              <button className={btnCls} onClick={() => savePrices(c.id)}>Save prices</button><span className="text-xs text-slate-500">Pre-filled when this customer is chosen on a new sale.</span></div>
            <div className="text-xs">{bal.filter(x => x.customer_id === c.id).map(x => <div key={x.sale_id}>#{x.receipt_no} - {x.sale_date} - {x.birds} birds - {fcfa(x.total)} - {x.status}</div>)}
              {bal.every(x => x.customer_id !== c.id) && 'No purchases yet.'}</div></td></tr>}</Fragment>; })}
        {view.length === 0 && <tr><td colSpan={9} className="px-3 py-4 text-slate-500">No customers found.</td></tr>}</tbody></table></Card>
    </div>);
}
