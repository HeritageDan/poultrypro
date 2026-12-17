import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import type { Batch, DailyRow } from '../lib/types';
import { int, num, pct, today } from '../lib/format';
import { cumulativeMortalityPct, dailyMortalityPct, unusualValue } from '../lib/finance';
import { getFarmSnapshot, newUuid, offlineViews, runMutation, subscribeSync } from '../lib/offline';
import { Alert, btnCls, Card, Field, inputCls, Stat } from '../components/ui';

const blank = { deaths: '0', culls: '0', additions: '0', transfers_out: '0', transfers_in: '0', feed_kg: '', avg_weight_g: '', water_l: '', temperature_c: '', health_notes: '', notes: '' };

export default function Daily() {
  const { farmId, role } = useAuth();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState('');
  const [date, setDate] = useState(today());
  const [shift, setShift] = useState('day');
  const [opening, setOpening] = useState('');
  const [suggested, setSuggested] = useState<number | null>(null);
  const [f, setF] = useState(blank);
  const [rows, setRows] = useState<DailyRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedTypes, setFeedTypes] = useState<{ id: string; name: string }[]>([]);
  const [feedTypeId, setFeedTypeId] = useState('');
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setOk(false); };
  const batch = batches.find(b => b.id === batchId);

  const loadAll = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      const active = snap.batches.filter(b => b.status === 'active').sort((a, b) => b.acquisition_date.localeCompare(a.acquisition_date)) as Batch[];
      setBatches(active);
      setFeedTypes([...snap.feed_types].sort((a, b) => a.name.localeCompare(b.name)).map(ft => ({ id: ft.id, name: ft.name })));
      const targetBatch = active.find(b => b.id === batchId)?.id || active[0]?.id || '';
      if (targetBatch && targetBatch !== batchId) setBatchId(targetBatch);
      if (targetBatch) {
        const bRows = snap.daily_production
          .filter(d => d.batch_id === targetBatch)
          .sort((a, b) => b.record_date.localeCompare(a.record_date) || a.shift.localeCompare(b.shift))
          .slice(0, 60) as DailyRow[];
        setRows(bRows);
        const sug = offlineViews.openingPopulation(snap, targetBatch, date);
        setSuggested(sug);
        setOpening(String(sug));
      } else {
        setRows([]);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role, batchId, date]);

  useEffect(() => {
    void loadAll(true);
    return subscribeSync(() => void loadAll(false));
  }, [loadAll]);

  const m = { deaths: num(f.deaths), culls: num(f.culls), additions: num(f.additions), transfersOut: num(f.transfers_out), transfersIn: num(f.transfers_in) };
  const closing = num(opening) - m.deaths - m.culls + m.additions - m.transfersOut + m.transfersIn;
  const negs = Object.values(m).some(v => v < 0);

  const warnings = useMemo(() => {
    const w: string[] = []; const hist = rows.filter(r => r.record_date < date).slice(0, 14);
    if (unusualValue(hist.map(r => dailyMortalityPct(r.opening_population, r.deaths)), dailyMortalityPct(num(opening), m.deaths))) w.push('Mortality today is unusually high compared with this batch\'s recent days.');
    if (f.feed_kg !== '' && unusualValue(hist.map(r => r.feed_kg), num(f.feed_kg))) w.push('Feed consumption is unusually high compared with recent days.');
    if (f.feed_kg !== '' && hist.length >= 3 && num(f.feed_kg) < hist.reduce((a, r) => a + r.feed_kg, 0) / hist.length * 0.5) w.push('Feed consumption is less than half the recent average. Check for illness or a feeder problem.');
    if (m.deaths > 0 && num(opening) > 0 && dailyMortalityPct(num(opening), m.deaths) >= 1) w.push('Daily mortality is 1% or more. Consider calling your veterinarian.');
    return w;
  }, [rows, date, opening, f.feed_kg, m.deaths]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!farmId) return;
    setErr(null); setOk(false);
    if (negs) return setErr('Values cannot be negative.');
    if (closing < 0) return setErr('Closing population would be negative. Check the numbers.');
    if (!batch || date < batch.acquisition_date) return setErr('Date cannot be before the batch acquisition date.');
    setBusy(true);
    try {
      await runMutation(farmId, role, `Daily record (${batch.code}, ${date})`, {
        type: 'insert_daily',
        row: {
          id: newUuid(),
          farm_id: farmId,
          batch_id: batchId,
          record_date: date,
          shift,
          opening_population: num(opening),
          deaths: m.deaths,
          culls: m.culls,
          additions: m.additions,
          transfers_out: m.transfersOut,
          transfers_in: m.transfersIn,
          feed_kg: num(f.feed_kg),
          avg_weight_g: f.avg_weight_g === '' ? null : num(f.avg_weight_g),
          water_l: f.water_l === '' ? null : num(f.water_l),
          temperature_c: f.temperature_c === '' ? null : num(f.temperature_c),
          feed_type_id: feedTypeId || null,
          health_notes: f.health_notes || null,
          notes: f.notes || null,
        },
      });
      setF(blank);
      setOk(true);
      await loadAll(false);
    } catch (e) {
      const msg = (e as Error).message;
      setErr(msg.includes('23505') || msg.toLowerCase().includes('duplicate') ? 'A record for this batch, date and shift already exists. Choose another shift or date.' : msg);
    } finally {
      setBusy(false);
    }
  }

  const totalDeaths = rows.reduce((a, r) => a + r.deaths, 0), totalFeed = rows.reduce((a, r) => a + r.feed_kg, 0);
  const latest = rows[0];
  if (batches.length === 0 && !err) return <Card><p className="text-sm">No active batches. Create a batch and set it to Active first.</p></Card>;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Daily Production</h1>
      {err && <Alert kind="error">{err}</Alert>}{ok && <Alert kind="info">Record saved.</Alert>}
      {batch && <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Chicks purchased" value={int(batch.chicks_purchased)} /><Stat label="Last closing population" value={latest ? int(latest.closing_population) : '-'} />
        <Stat label="Cumulative mortality" value={pct(cumulativeMortalityPct(batch.chicks_purchased, totalDeaths))} /><Stat label="Feed recorded" value={`${int(totalFeed)} kg`} /></div>}
      <Card><form onSubmit={submit} className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="col-span-2"><Field label="Batch"><select className={inputCls} value={batchId} onChange={e => setBatchId(e.target.value)}>{batches.map(b => <option key={b.id} value={b.id}>{b.code} - {b.name}</option>)}</select></Field></div>
        <Field label="Date"><input type="date" className={inputCls} value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Shift / event"><input className={inputCls} value={shift} onChange={e => setShift(e.target.value || 'day')} /></Field>
        <Field label="Opening population" hint={suggested !== null ? `Suggested: ${int(suggested)}` : undefined}><input type="number" min="0" className={inputCls} value={opening} onChange={e => setOpening(e.target.value)} required /></Field>
        <Field label="Deaths"><input type="number" min="0" className={inputCls} value={f.deaths} onChange={set('deaths')} /></Field>
        <Field label="Culled"><input type="number" min="0" className={inputCls} value={f.culls} onChange={set('culls')} /></Field>
        <Field label="Added"><input type="number" min="0" className={inputCls} value={f.additions} onChange={set('additions')} /></Field>
        <Field label="Transferred out"><input type="number" min="0" className={inputCls} value={f.transfers_out} onChange={set('transfers_out')} /></Field>
        <Field label="Transferred in"><input type="number" min="0" className={inputCls} value={f.transfers_in} onChange={set('transfers_in')} /></Field>
        <Field label="Closing population"><div className={`rounded-lg px-3 py-2 text-sm font-semibold ${closing < 0 ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-800'}`}>{int(closing)}</div></Field>
        <Field label="Feed consumed (kg) *"><input type="number" min="0" step="0.1" className={inputCls} value={f.feed_kg} onChange={set('feed_kg')} required /></Field>
        <Field label="Feed type" hint="Deducts from stock and costs the feed"><select className={inputCls} value={feedTypeId} onChange={e => setFeedTypeId(e.target.value)}><option value="">Not specified</option>{feedTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Average weight (g)"><input type="number" min="0" className={inputCls} value={f.avg_weight_g} onChange={set('avg_weight_g')} /></Field>
        <Field label="Water (litres)"><input type="number" min="0" className={inputCls} value={f.water_l} onChange={set('water_l')} /></Field>
        <Field label="Temperature (°C)"><input type="number" step="0.1" className={inputCls} value={f.temperature_c} onChange={set('temperature_c')} /></Field>
        <div className="col-span-2"><Field label="Health observations"><input className={inputCls} value={f.health_notes} onChange={set('health_notes')} /></Field></div>
        <div className="col-span-2"><Field label="Notes"><input className={inputCls} value={f.notes} onChange={set('notes')} /></Field></div>
        <div className="col-span-2 space-y-2 md:col-span-4">{warnings.map(w => <Alert key={w} kind="warn">{w}</Alert>)}
          <button className={btnCls} disabled={busy || closing < 0}>{busy ? 'Saving...' : 'Save daily record'}</button></div>
      </form></Card>
      <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>
        {['Date', 'Shift', 'Opening', 'Deaths', 'Culls', 'Closing', 'Feed kg', 'Wt g', 'Daily mort.'].map(h => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>
        {rows.map(r => <tr key={r.id} className="border-t"><td className="px-3 py-2">{r.record_date}</td><td className="px-3 py-2">{r.shift}</td><td className="px-3 py-2">{int(r.opening_population)}</td>
          <td className="px-3 py-2">{r.deaths}</td><td className="px-3 py-2">{r.culls}</td><td className="px-3 py-2">{int(r.closing_population)}</td><td className="px-3 py-2">{r.feed_kg}</td>
          <td className="px-3 py-2">{r.avg_weight_g ?? '-'}</td><td className="px-3 py-2">{pct(dailyMortalityPct(r.opening_population, r.deaths))}</td></tr>)}
        {rows.length === 0 && <tr><td colSpan={9} className="px-3 py-4 text-slate-500">No records yet for this batch.</td></tr>}</tbody></table></Card>
    </div>);
}
