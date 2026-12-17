import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { configured } from './lib/supabase';
import Layout from './components/Layout';
import Login from './pages/Login'; import FarmSetup from './pages/FarmSetup'; import Batches from './pages/Batches'; import Daily from './pages/Daily'; import Health from './pages/Health'; import Settings from './pages/Settings'; import Expenses from './pages/Expenses'; import Feed from './pages/Feed'; import Inventory from './pages/Inventory'; import Sales from './pages/Sales'; import Reports from './pages/Reports'; import Pricing from './pages/Pricing'; import Dashboard from './pages/Dashboard';
import { Alert } from './components/ui';


function Gate() {
  const { session, farmId, loading } = useAuth();
  if (!configured) return <div className="m-6"><Alert kind="error">Supabase is not configured. Copy .env.example to .env and set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.</Alert></div>;
  if (loading) return <p className="m-6 text-sm text-slate-500">Loading...</p>;
  if (!session) return <Login />;
  if (!farmId) return <FarmSetup />;
  return <Routes key={farmId}><Route element={<Layout />}>
    <Route path="/batches" element={<Batches />} /><Route path="/daily" element={<Daily />} /><Route path="/expenses" element={<Expenses />} /><Route path="/feed" element={<Feed />} /><Route path="/inventory" element={<Inventory />} /><Route path="/sales" element={<Sales />} /><Route path="/reports" element={<Reports />} /><Route path="/pricing" element={<Pricing />} /><Route path="/" element={<Dashboard />} />
    <Route path="/health" element={<Health />} /><Route path="/settings" element={<Settings />} /><Route path="*" element={<Navigate to="/" />} /></Route></Routes>;
}
export default function App() { return <BrowserRouter><AuthProvider><Gate /></AuthProvider></BrowserRouter>; }
