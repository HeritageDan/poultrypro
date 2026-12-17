import { FormEvent, useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth, Role } from '../lib/auth';
import { Alert, btnCls, btnGhost, Card, Field, inputCls } from '../components/ui';

interface Member { user_id: string; email: string; full_name: string | null; role: Role }
export default function Settings() {
  const { session, farmId, farmName, farms, role, isDemo, reminderDays, refreshFarm, selectFarm } = useAuth();
  const [name, setName] = useState(farmName); const [days, setDays] = useState(String(reminderDays)); const [me, setMe] = useState(''); const [members, setMembers] = useState<Member[]>([]);
  const [inv, setInv] = useState({ email: '', role: 'worker' as Role }); const [err, setErr] = useState<string | null>(null); const [note, setNote] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const owner = role === 'owner', canSeeTeam = role === 'owner' || role === 'manager'; const demo = farms.find(f => f.is_demo);
  const msg = (e: { message: string } | null, ok: string) => { setErr(e?.message ?? null); setNote(e ? null : ok); return !e; };

  const loadTeam = useCallback(async () => { if (!canSeeTeam || !farmId) return setMembers([]); const { data, error } = await supabase.rpc('list_members', { p_farm: farmId }); if (error) setErr(error.message); else setMembers((data ?? []) as Member[]); }, [farmId, canSeeTeam]);
  useEffect(() => { void loadTeam(); }, [loadTeam]);
  useEffect(() => { if (session) supabase.from('profiles').select('full_name').eq('id', session.user.id).maybeSingle().then(({ data }) => setMe(data?.full_name ?? '')); }, [session]);
  useEffect(() => { setName(farmName); setDays(String(reminderDays)); }, [farmName, reminderDays]);

  async function saveFarm(e: FormEvent) { e.preventDefault(); const d = Number(days); if (!name.trim() || !Number.isInteger(d) || d < 0 || d > 30) return setErr('Enter a farm name and reminder days between 0 and 30.');
    const { error } = await supabase.from('farms').update({ name: name.trim(), vaccination_reminder_days: d }).eq('id', farmId); if (msg(error, 'Farm settings saved.')) await refreshFarm(); }
  async function saveMe(e: FormEvent) { e.preventDefault(); if (!session) return; const { error } = await supabase.from('profiles').upsert({ id: session.user.id, full_name: me.trim() || null }); msg(error, 'Name saved.'); }
  async function invite(e: FormEvent) { e.preventDefault(); const { error } = await supabase.rpc('add_member_by_email', { p_farm: farmId, p_email: inv.email, p_role: inv.role }); if (msg(error, 'Team member added.')) { setInv({ ...inv, email: '' }); await loadTeam(); } }
  async function setRole(m: Member, r: Role) { const { error } = await supabase.from('farm_members').update({ role: r }).eq('farm_id', farmId).eq('user_id', m.user_id); if (msg(error, 'Role updated.')) await loadTeam(); }
  async function remove(m: Member) { if (!window.confirm(`Remove ${m.email} from this farm?`)) return; const { error } = await supabase.from('farm_members').delete().eq('farm_id', farmId).eq('user_id', m.user_id); if (msg(error, 'Member removed.')) await loadTeam(); }
  async function makeDemo() { setBusy(true); const { data, error } = await supabase.rpc('create_demo_farm'); setBusy(false); if (msg(error, 'Sample farm created. Use the farm switcher in the menu to move between farms.')) { await refreshFarm(); selectFarm(data as string); } }
  async function dropDemo() { if (!demo || !window.confirm('Delete the sample farm and everything in it? Your real farm is not affected.')) return; setBusy(true); const { error } = await supabase.rpc('delete_demo_farm', { p_farm: demo.id }); setBusy(false);
    if (msg(error, 'Sample farm deleted.')) { const real = farms.find(f => !f.is_demo); if (real) selectFarm(real.id); await refreshFarm(); } }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Settings</h1>
      {err && <Alert kind="error">{err}</Alert>}{note && <Alert kind="info">{note}</Alert>}
      <Card><form onSubmit={saveFarm} className="grid grid-cols-2 gap-3 md:grid-cols-4"><h2 className="col-span-2 font-semibold md:col-span-4">Farm</h2>
        <div className="col-span-2"><Field label="Farm name"><input className={inputCls} disabled={!owner} value={name} onChange={e => setName(e.target.value)} /></Field></div>
        <Field label="Vaccination reminders start (days before)"><input type="number" min="0" max="30" className={inputCls} disabled={!owner} value={days} onChange={e => setDays(e.target.value)} /></Field>
        <Field label="Currency / language"><div className="rounded-lg bg-slate-100 px-3 py-2 text-sm">FCFA (XAF) · English<div className="text-xs text-slate-500">French is planned</div></div></Field>
        <div className="col-span-2 md:col-span-4">{owner ? <button className={btnCls}>Save farm settings</button> : <p className="text-xs text-slate-500">Only the farm owner can change these.</p>}</div></form></Card>
      <Card><form onSubmit={saveMe} className="flex flex-wrap items-end gap-3"><Field label="Your name"><input className={inputCls} value={me} onChange={e => setMe(e.target.value)} /></Field><button className={btnGhost}>Save</button><span className="text-sm text-slate-500">{session?.user.email}</span></form></Card>
      {canSeeTeam && <Card className="space-y-3"><h2 className="font-semibold">Team</h2>
        <table className="w-full text-sm"><tbody>{members.map(m => <tr key={m.user_id} className="border-t"><td className="py-2">{m.full_name ?? m.email}<div className="text-xs text-slate-500">{m.full_name ? m.email : ''}</div></td>
          <td className="py-2">{owner ? <select className={`${inputCls} max-w-[9rem]`} value={m.role} onChange={e => setRole(m, e.target.value as Role)}><option value="owner">Owner</option><option value="manager">Manager</option><option value="worker">Worker</option></select> : m.role}</td>
          <td className="py-2 text-right">{owner && m.user_id !== session?.user.id && <button className={btnGhost} onClick={() => remove(m)}>Remove</button>}</td></tr>)}</tbody></table>
        {owner && <form onSubmit={invite} className="flex flex-wrap items-end gap-3"><Field label="Add by email" hint="They must create an account first"><input type="email" required className={inputCls} value={inv.email} onChange={e => setInv({ ...inv, email: e.target.value })} /></Field>
          <Field label="Role"><select className={inputCls} value={inv.role} onChange={e => setInv({ ...inv, role: e.target.value as Role })}><option value="worker">Worker</option><option value="manager">Manager</option><option value="owner">Owner</option></select></Field><button className={btnCls}>Add</button></form>}
        <p className="text-xs text-slate-500">Workers can record production, sales and health data but cannot delete financial records, cancel sales or approve prices. Managers can; only owners manage the team.</p></Card>}
      <Card className="space-y-2"><h2 className="font-semibold">Sample data</h2>
        <p className="text-sm text-slate-600">The sample farm is a separate farm with two example batches, sales, feed and health records. It never mixes with your real farm's records or reports. Names, prices and health entries are examples only.</p>
        {demo ? <div className="flex gap-2"><button className={btnGhost} onClick={() => selectFarm(demo.id)} disabled={isDemo}>{isDemo ? 'Viewing sample farm' : 'Switch to sample farm'}</button>{demo.role === 'owner' && <button className={btnGhost} onClick={dropDemo} disabled={busy}>Delete sample farm</button>}</div>
          : <button className={btnCls} onClick={makeDemo} disabled={busy}>{busy ? 'Creating...' : 'Create sample farm'}</button>}</Card>
    </div>);
}
