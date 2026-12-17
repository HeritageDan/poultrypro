import { FormEvent, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Alert, btnCls, Card, Field, inputCls } from '../components/ui';

export default function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in'); const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const { error, data } = mode === 'in' ? await supabase.auth.signInWithPassword({ email, password }) : await supabase.auth.signUp({ email, password });
    if (error) setMsg(error.message); else if (mode === 'up' && !data.session) setMsg('Account created. Check your email to confirm, then sign in.');
    setBusy(false);
  }
  return (
    <div className="mx-auto mt-16 max-w-sm p-4"><Card className="space-y-4">
      <h1 className="text-xl font-bold text-emerald-800">PoultryPro</h1><p className="text-sm text-slate-500">Broiler farm management and profit optimization</p>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Email"><input className={inputCls} type="email" required value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <Field label="Password" hint={mode === 'up' ? 'At least 6 characters' : undefined}><input className={inputCls} type="password" required minLength={6} value={password} onChange={e => setPassword(e.target.value)} /></Field>
        {msg && <Alert kind="error">{msg}</Alert>}
        <button className={`${btnCls} w-full`} disabled={busy}>{busy ? 'Please wait...' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
      <button className="text-sm text-emerald-700 underline" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>{mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in'}</button>
    </Card></div>);
}
