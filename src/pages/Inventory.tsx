import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import type { Batch } from '../lib/types';
import { fcfa, num, today } from '../lib/format';
import { getFarmSnapshot, newUuid, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, Card, Field, inputCls } from '../components/ui';

const CATS = ['Vaccines and medications', 'Bedding', 'Cleaning supplies', 'Packaging', 'Equipment', 'Other'];
interface Item { id: string; name: string; category: string; unit: string; reorder_level: number }
interface Mv { id: string; item_id: string; batch_id: string | null; moved_on: string; quantity: number; reason: string; unit_cost: number | null; notes: string | null }

export default function Inventory() {
  const { farmId, role } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [mvs, setMvs] = useState<Mv[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState({ name: '', category: CATS[0], unit: '', reorder: '' });
  const [m, setM] = useState({ item_id: '', reason: 'purchase', qty: '', unit_cost: '', batch_id: '', date: today(), notes: '' });

  const load = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      setItems([...snap.inventory_items].sort((a, b) => a.name.localeCompare(b.name)));
      setMvs([...snap.inventory_movements].sort((a, b) => b.moved_on.localeCompare(a.moved_on)).slice(0, 1000));
      setBatches(snap.batches as Batch[]);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role]);

  useEffect(() => {
    void load(true);
    return subscribeSync(() => void load(false));
  }, [load]);

  const stock = useMemo(() => items.map(i => { const ms = mvs.filter(x => x.item_id === i.id); const s = ms.reduce((a, x) => a + x.quantity, 0);
    const pu = ms.filter(x => x.reason === 'purchase' && x.unit_cost !== null); const q = pu.reduce((a, x) => a + x.quantity, 0);
    return { i, s, avg: q > 0 ? pu.reduce((a, x) => a + x.quantity * (x.unit_cost ?? 0), 0) / q : null, low: s <= i.reorder_level }; }), [items, mvs]);
  const cur = stock.find(x => x.i.id === m.item_id);

  async function addItem(e: FormEvent) {
    e.preventDefault();
    if (!farmId) return;
    setErr(null);
    try {
      await runMutation(farmId, role, `Add inventory item ${n.name.trim()}`, {
        type: 'insert_inv_item',
        row: { id: newUuid(), farm_id: farmId, name: n.name.trim(), category: n.category, unit: n.unit.trim(), reorder_level: num(n.reorder) },
      });
      setN({ ...n, name: '', unit: '', reorder: '' });
      await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function addMove(e: FormEvent) {
    e.preventDefault();
    if (!farmId) return;
    setErr(null);
    const q = num(m.qty);
    if (!m.item_id) return setErr('Choose an item.');
    if (m.reason === 'adjustment' ? q === 0 : !(q > 0)) return setErr('Enter a quantity (above 0).');
    if (m.reason === 'purchase' && (m.unit_cost === '' || num(m.unit_cost) < 0)) return setErr('Enter the unit cost for a purchase.');
    if ((m.reason === 'consumption' || m.reason === 'waste') && !m.batch_id) return setErr('Choose the batch that used the item, so its cost is charged to that batch.');
    const signed = m.reason === 'purchase' ? q : m.reason === 'adjustment' ? q : -q;
    if (cur && cur.s + signed < 0) return setErr(`Not enough stock: only ${cur.s} ${cur.i.unit} available.`);
    try {
      await runMutation(farmId, role, `Inventory ${m.reason} (${cur?.i.name ?? 'item'})`, {
        type: 'insert_inv_move',
        row: {
          id: newUuid(),
          farm_id: farmId,
          item_id: m.item_id,
          batch_id: m.batch_id || null,
          moved_on: m.date,
          quantity: signed,
          reason: m.reason as 'purchase' | 'consumption' | 'adjustment' | 'waste',
          unit_cost: m.reason === 'purchase' ? Math.round(num(m.unit_cost)) : null,
          notes: m.notes || null,
        },
      });
      setM({ ...m, qty: '', unit_cost: '', notes: '' });
      await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const name = (id: string) => items.find(i => i.id === id)?.name ?? '';
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Inventory</h1>
      {err && <Alert kind="error">{err}</Alert>}
      <Alert kind="info">Feed stock is managed in Feed Management. Items used on a batch are charged to it at their average purchase cost.</Alert>
      {stock.filter(x => x.low).map(x => <Alert key={x.i.id} kind="warn">{x.i.name}: low stock, {x.s} {x.i.unit} left.</Alert>)}
      <div className="grid gap-4 md:grid-cols-2">
        <Card><form onSubmit={addItem} className="grid grid-cols-2 gap-2"><h2 className="col-span-2 font-semibold">Add item</h2>
          <Field label="Name"><input className={inputCls} required value={n.name} onChange={e => setN({ ...n, name: e.target.value })} /></Field>
          <Field label="Category"><select className={inputCls} value={n.category} onChange={e => setN({ ...n, category: e.target.value })}>{CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Unit"><input className={inputCls} required value={n.unit} onChange={e => setN({ ...n, unit: e.target.value })} placeholder="bottle, bag, box" /></Field>
          <Field label="Low-stock level"><input type="number" min="0" className={inputCls} value={n.reorder} onChange={e => setN({ ...n, reorder: e.target.value })} /></Field>
          <div className="col-span-2"><button className={btnCls}>Add item</button></div></form></Card>
        <Card><form onSubmit={addMove} className="grid grid-cols-2 gap-2"><h2 className="col-span-2 font-semibold">Record movement</h2>
          <Field label="Item"><select className={inputCls} value={m.item_id} onChange={e => setM({ ...m, item_id: e.target.value })}><option value="">Select...</option>{items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
          <Field label="Type"><select className={inputCls} value={m.reason} onChange={e => setM({ ...m, reason: e.target.value })}><option value="purchase">Purchase</option><option value="consumption">Used on a batch</option><option value="waste">Waste / expired</option><option value="adjustment">Stock count adjustment (+/-)</option></select></Field>
          <Field label={`Quantity${cur ? ` (${cur.i.unit})` : ''}`}><input type="number" step="any" className={inputCls} value={m.qty} onChange={e => setM({ ...m, qty: e.target.value })} /></Field>
          {m.reason === 'purchase' ? <Field label="Unit cost (FCFA)"><input type="number" min="0" className={inputCls} value={m.unit_cost} onChange={e => setM({ ...m, unit_cost: e.target.value })} /></Field> :
            (m.reason === 'consumption' || m.reason === 'waste') ? <Field label="Batch"><select className={inputCls} value={m.batch_id} onChange={e => setM({ ...m, batch_id: e.target.value })}><option value="">Select...</option>{batches.map(b => <option key={b.id} value={b.id}>{b.code}</option>)}</select></Field> : <div />}
          <Field label="Date"><input type="date" className={inputCls} value={m.date} onChange={e => setM({ ...m, date: e.target.value })} /></Field>
          <Field label="Notes"><input className={inputCls} value={m.notes} onChange={e => setM({ ...m, notes: e.target.value })} /></Field>
          <div className="col-span-2"><button className={btnCls}>Save movement</button></div></form></Card>
      </div>
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Item', 'Category', 'Stock', 'Avg cost', 'Value'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {stock.map(x => <tr key={x.i.id} className="border-t"><td className="px-3 py-2 font-medium">{x.i.name}</td><td className="px-3 py-2">{x.i.category}</td><td className={`px-3 py-2 font-semibold ${x.low ? 'text-red-700' : ''}`}>{x.s} {x.i.unit}</td>
          <td className="px-3 py-2">{x.avg ? fcfa(x.avg) : '-'}</td><td className="px-3 py-2">{x.avg ? fcfa(x.s * x.avg) : '-'}</td></tr>)}
        {items.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-slate-500">No items yet.</td></tr>}</tbody></table></Card>
      <h2 className="text-lg font-semibold">Movement history</h2>
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Date', 'Item', 'Type', 'Quantity', 'Batch', 'Notes'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {mvs.slice(0, 50).map(x => <tr key={x.id} className="border-t"><td className="px-3 py-2">{x.moved_on}</td><td className="px-3 py-2">{name(x.item_id)}</td><td className="px-3 py-2">{x.reason}</td><td className="px-3 py-2">{x.quantity > 0 ? '+' : ''}{x.quantity}</td>
          <td className="px-3 py-2">{batches.find(b => b.id === x.batch_id)?.code ?? '-'}</td><td className="px-3 py-2">{x.notes}</td></tr>)}</tbody></table></Card>
    </div>);
}
