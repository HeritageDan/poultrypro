import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import type { Batch } from '../lib/types';
import { fcfa, int, num, today } from '../lib/format';
import { avgCostPerKg, feedCost, feedPerSurvivingBird, fcr, isLowStock, stockKg, weightGainKg } from '../lib/finance';
import { getFarmSnapshot, newUuid, OfflineOp, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, Card, Field, inputCls } from '../components/ui';

interface FT { id: string; name: string; stage: string | null; reorder_level_kg: number }
interface FP { id: string; feed_type_id: string; purchase_date: string; supplier: string | null; quantity_kg: number; total_price: number }
interface FC { batch_id: string; feed_type_id: string; quantity_kg: number; wasted_kg: number }
interface DP { batch_id: string; record_date: string; feed_kg: number; avg_weight_g: number | null; closing_population: number }

export default function Feed() {
  const { farmId, role } = useAuth();
  const [types, setTypes] = useState<FT[]>([]);
  const [buys, setBuys] = useState<FP[]>([]);
  const [cons, setCons] = useState<FC[]>([]);
  const [daily, setDaily] = useState<DP[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [sold, setSold] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [t, setT] = useState({ name: '', stage: 'starter', reorder: '' });
  const [p, setP] = useState({ feed_type_id: '', date: today(), supplier: '', kg: '', price: '' });
  const [w, setW] = useState({ feed_type_id: '', batch_id: '', date: today(), kg: '' });

  const load = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      setTypes([...snap.feed_types].sort((a, b) => a.name.localeCompare(b.name)));
      setBuys([...snap.feed_purchases].sort((a, b) => b.purchase_date.localeCompare(a.purchase_date)));
      setCons(snap.feed_consumption);
      setDaily([...snap.daily_production].sort((a, b) => b.record_date.localeCompare(a.record_date)));
      setBatches([...snap.batches].sort((a, b) => b.acquisition_date.localeCompare(a.acquisition_date)) as Batch[]);
      setSold(new Set(snap.sale_items.map(x => x.batch_id)));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role]);

  useEffect(() => {
    void load(true);
    return subscribeSync(() => void load(false));
  }, [load]);

  const perType = useMemo(() => types.map(ft => {
    const pb = buys.filter(x => x.feed_type_id === ft.id), cs = cons.filter(x => x.feed_type_id === ft.id);
    const purchased = pb.reduce((a, x) => a + x.quantity_kg, 0), consumed = cs.reduce((a, x) => a + x.quantity_kg, 0), wasted = cs.reduce((a, x) => a + x.wasted_kg, 0);
    const avg = avgCostPerKg(pb.map(x => ({ kg: x.quantity_kg, price: x.total_price }))), stock = stockKg(purchased, consumed, wasted);
    return { ft, purchased, consumed, wasted, avg, stock, low: isLowStock(stock, ft.reorder_level_kg), value: avg ? Math.round(stock * avg) : 0 };
  }), [types, buys, cons]);

  const perBatch = useMemo(() => batches.map(b => {
    const rows = daily.filter(r => r.batch_id === b.id); const latest = rows[0]; const wRow = rows.find(r => r.avg_weight_g !== null);
    const dailyFeed = rows.reduce((a, r) => a + r.feed_kg, 0);
    const cs = cons.filter(x => x.batch_id === b.id); const consumed = cs.reduce((a, x) => a + x.quantity_kg, 0);
    let cost: number | null = 0; for (const x of cs) { const pt = perType.find(y => y.ft.id === x.feed_type_id); const c = feedCost(x.quantity_kg, x.wasted_kg, pt?.avg ?? null); cost = cost === null || c === null ? null : cost + c; }
    const live = latest?.closing_population ?? 0; const startW = (b as unknown as { start_avg_weight_g: number | null }).start_avg_weight_g ?? null;
    const g = weightGainKg(live, wRow?.avg_weight_g ?? null, b.chicks_purchased, startW);
    return { b, dailyFeed, consumed, cost, perBird: feedPerSurvivingBird(dailyFeed, live), fcr: fcr(dailyFeed, g.gainKg, g.complete && !sold.has(b.id)), mismatch: dailyFeed > 0 && Math.abs(dailyFeed - consumed) / dailyFeed > 0.02 };
  }).filter(x => x.dailyFeed > 0 || x.consumed > 0), [batches, daily, cons, perType, sold]);

  async function run(label: string, op: OfflineOp, done: () => void) {
    if (!farmId) return;
    setErr(null);
    try {
      await runMutation(farmId, role, label, op);
      done();
      await load(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const addType = (e: FormEvent) => {
    e.preventDefault();
    if (!farmId) return;
    void run(`Add feed type ${t.name.trim()}`, {
      type: 'insert_feed_type',
      row: { id: newUuid(), farm_id: farmId, name: t.name.trim(), stage: t.stage, reorder_level_kg: num(t.reorder) },
    }, () => setT({ name: '', stage: 'starter', reorder: '' }));
  };

  const addBuy = (e: FormEvent) => {
    e.preventDefault();
    if (!farmId) return;
    if (!(num(p.kg) > 0) || num(p.price) < 0 || !p.feed_type_id) return setErr('Choose a feed type and enter a quantity above 0 and a price.');
    void run(`Feed purchase (${p.kg} kg)`, {
      type: 'insert_feed_purchase',
      row: { id: newUuid(), farm_id: farmId, feed_type_id: p.feed_type_id, batch_id: null, purchase_date: p.date, supplier: p.supplier || null, quantity_kg: num(p.kg), total_price: Math.round(num(p.price)) },
    }, () => setP({ ...p, kg: '', price: '' }));
  };

  const addWaste = (e: FormEvent) => {
    e.preventDefault();
    if (!farmId) return;
    if (!(num(w.kg) > 0) || !w.feed_type_id || !w.batch_id) return setErr('Choose a feed type, a batch and a waste quantity above 0.');
    void run(`Feed wastage (${w.kg} kg)`, {
      type: 'insert_feed_waste',
      row: { id: newUuid(), farm_id: farmId, batch_id: w.batch_id, feed_type_id: w.feed_type_id, consumed_on: w.date, quantity_kg: 0, wasted_kg: num(w.kg), daily_id: null },
    }, () => setW({ ...w, kg: '' }));
  };

  const alerts = perType.filter(x => x.low);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Feed Management</h1>
      {err && <Alert kind="error">{err}</Alert>}
      {alerts.map(a => <Alert key={a.ft.id} kind={a.stock < 0 ? 'error' : 'warn'}>{a.stock < 0 ? `${a.ft.name}: stock is negative (${int(a.stock)} kg). Record the missing purchase.` : `${a.ft.name}: low stock, ${int(a.stock)} kg left (reorder level ${int(a.ft.reorder_level_kg)} kg).`}</Alert>)}
      <div className="grid gap-4 md:grid-cols-3">
        <Card><form onSubmit={addType} className="space-y-2"><h2 className="font-semibold">Add feed type</h2>
          <Field label="Name"><input className={inputCls} required value={t.name} onChange={e => setT({ ...t, name: e.target.value })} /></Field>
          <Field label="Stage"><select className={inputCls} value={t.stage} onChange={e => setT({ ...t, stage: e.target.value })}><option value="starter">Starter</option><option value="grower">Grower</option><option value="finisher">Finisher</option><option value="other">Other</option></select></Field>
          <Field label="Low-stock level (kg)"><input type="number" min="0" className={inputCls} value={t.reorder} onChange={e => setT({ ...t, reorder: e.target.value })} /></Field><button className={btnCls}>Add</button></form></Card>
        <Card><form onSubmit={addBuy} className="space-y-2"><h2 className="font-semibold">Record feed purchase</h2>
          <Field label="Feed type"><select className={inputCls} value={p.feed_type_id} onChange={e => setP({ ...p, feed_type_id: e.target.value })}><option value="">Select...</option>{types.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <div className="grid grid-cols-2 gap-2"><Field label="Date"><input type="date" className={inputCls} value={p.date} onChange={e => setP({ ...p, date: e.target.value })} /></Field>
            <Field label="Supplier"><input className={inputCls} value={p.supplier} onChange={e => setP({ ...p, supplier: e.target.value })} /></Field>
            <Field label="Quantity (kg)"><input type="number" min="0" step="any" className={inputCls} value={p.kg} onChange={e => setP({ ...p, kg: e.target.value })} /></Field>
            <Field label="Total price (FCFA)"><input type="number" min="0" className={inputCls} value={p.price} onChange={e => setP({ ...p, price: e.target.value })} /></Field></div><button className={btnCls}>Save purchase</button></form></Card>
        <Card><form onSubmit={addWaste} className="space-y-2"><h2 className="font-semibold">Record feed wastage</h2>
          <Field label="Feed type"><select className={inputCls} value={w.feed_type_id} onChange={e => setW({ ...w, feed_type_id: e.target.value })}><option value="">Select...</option>{types.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Batch"><select className={inputCls} value={w.batch_id} onChange={e => setW({ ...w, batch_id: e.target.value })}><option value="">Select...</option>{batches.map(x => <option key={x.id} value={x.id}>{x.code}</option>)}</select></Field>
          <div className="grid grid-cols-2 gap-2"><Field label="Date"><input type="date" className={inputCls} value={w.date} onChange={e => setW({ ...w, date: e.target.value })} /></Field>
            <Field label="Wasted (kg)"><input type="number" min="0" step="any" className={inputCls} value={w.kg} onChange={e => setW({ ...w, kg: e.target.value })} /></Field></div><button className={btnCls}>Save wastage</button></form></Card>
      </div>
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Feed', 'Purchased kg', 'Consumed kg', 'Wasted kg', 'Stock kg', 'Avg cost/kg', 'Stock value'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {perType.map(x => <tr key={x.ft.id} className="border-t"><td className="px-3 py-2 font-medium">{x.ft.name} <span className="text-xs text-slate-500">{x.ft.stage}</span></td><td className="px-3 py-2">{int(x.purchased)}</td><td className="px-3 py-2">{int(x.consumed)}</td>
          <td className="px-3 py-2">{int(x.wasted)}</td><td className={`px-3 py-2 font-semibold ${x.low ? 'text-red-700' : ''}`}>{int(x.stock)}</td><td className="px-3 py-2">{x.avg ? fcfa(x.avg) : '-'}</td><td className="px-3 py-2">{fcfa(x.value)}</td></tr>)}
        {types.length === 0 && <tr><td colSpan={7} className="px-3 py-4 text-slate-500">Add a feed type to start tracking stock.</td></tr>}</tbody></table></Card>
      <h2 className="text-lg font-semibold">Feed performance by batch</h2>
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{['Batch', 'Feed recorded kg', 'Feed cost', 'kg per surviving bird', 'FCR'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {perBatch.map(x => <tr key={x.b.id} className="border-t"><td className="px-3 py-2 font-medium">{x.b.code}</td><td className="px-3 py-2">{int(x.dailyFeed)}{x.mismatch && <div className="text-xs text-amber-700">Daily entries and feed ledger differ ({int(x.consumed)} kg): choose the feed type on daily entries.</div>}</td>
          <td className="px-3 py-2">{x.cost === null ? 'Unknown: no purchase recorded' : fcfa(x.cost)}</td><td className="px-3 py-2">{x.perBird.toFixed(2)}</td>
          <td className="px-3 py-2">{x.fcr.value === null ? 'Not available' : `${x.fcr.value.toFixed(2)} (${x.fcr.kind})`}</td></tr>)}
        {perBatch.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-slate-500">No feed recorded yet.</td></tr>}</tbody></table></Card>
      <p className="text-xs text-slate-500">FCR is "measured" only with a recent weigh-in and a day-old weight, and before any sales. Otherwise it is an estimate. The final FCR in the end-of-batch report will include birds sold.</p>
    </div>);
}
