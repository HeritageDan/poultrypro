import { FormEvent, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Alert, btnCls, Card, Field, inputCls } from '../components/ui';

export default function FarmSetup() {
  const { refreshFarm, farmError } = useAuth(); const [name, setName] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const { error } = await supabase.rpc('create_farm', { p_name: name.trim() });
      if (error) setErr(error.message); else await refreshFarm();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  const msg = err ?? farmError;
  return <div className="mx-auto mt-16 max-w-sm p-4"><Card className="space-y-4"><h1 className="text-xl font-bold">Set up your farm</h1>
    <form onSubmit={submit} className="space-y-3"><Field label="Farm name"><input className={inputCls} required value={name} onChange={e => setName(e.target.value)} /></Field>
      {msg && <Alert kind="error">{msg}</Alert>}<button className={btnCls} disabled={busy || !name.trim()}>{busy ? 'Creating...' : 'Create farm'}</button></form></Card></div>;
}
