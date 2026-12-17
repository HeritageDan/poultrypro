import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, Layers, ClipboardList, Wheat, Receipt, Syringe, Boxes, ShoppingCart, Tag, FileText, Settings, LogOut, Menu } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../lib/auth';
import ReminderBanner from './ReminderBanner';
import SyncBar from './SyncBar';
import PWAInstallButton from './PWAInstallButton';

const nav = [
  ['/', 'Dashboard', LayoutDashboard], ['/batches', 'Batches', Layers], ['/daily', 'Daily Production', ClipboardList], ['/feed', 'Feed Management', Wheat],
  ['/expenses', 'Expenses', Receipt], ['/health', 'Health & Vaccination', Syringe], ['/inventory', 'Inventory', Boxes], ['/sales', 'Sales & Customers', ShoppingCart],
  ['/pricing', 'Price Optimization', Tag], ['/reports', 'Reports', FileText], ['/settings', 'Settings', Settings],
] as const;

export default function Layout() {
  const [open, setOpen] = useState(false);
  const { farmName, session, farms, farmId, selectFarm, isDemo, signOut } = useAuth();
  return (
    <div className="flex min-h-screen">
      <aside className={`${open ? 'block' : 'hidden'} fixed inset-y-0 left-0 z-20 w-60 overflow-y-auto bg-emerald-900 p-3 text-emerald-50 md:static md:block`}>
        <div className="mb-4 px-2"><div className="text-lg font-bold">PoultryPro</div><div className="truncate text-xs text-emerald-200">{farmName}</div>{isDemo && <div className="mt-1 inline-block rounded bg-amber-400 px-1.5 text-xs font-semibold text-amber-950">SAMPLE DATA</div>}
          {farms.length > 1 && <select aria-label="Switch farm" className="mt-2 w-full rounded bg-emerald-800 px-1 py-1 text-xs" value={farmId ?? ''} onChange={e => selectFarm(e.target.value)}>{farms.map(f => <option key={f.id} value={f.id}>{f.is_demo ? 'Demo: ' : ''}{f.name}</option>)}</select>}</div>
        <nav className="space-y-1">{nav.map(([to, label, Icon]) => (
          <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)}
            className={({ isActive }) => `flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-emerald-700 font-medium' : 'hover:bg-emerald-800'}`}><Icon size={16} />{label}</NavLink>))}</nav>
        <PWAInstallButton />
        <button onClick={() => void signOut()} className="mt-6 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-emerald-800"><LogOut size={16} />Sign out</button>
        <div className="mt-2 truncate px-3 text-xs text-emerald-300">{session?.user.email}</div>
      </aside>
      <div className="flex-1">
        <header className="flex items-center gap-2 border-b bg-white px-4 py-3 md:hidden"><button onClick={() => setOpen(!open)} aria-label="Menu"><Menu /></button><span className="font-semibold">PoultryPro</span><PWAInstallButton compact /></header>
        <main className="mx-auto max-w-6xl p-4 md:p-6"><SyncBar /><ReminderBanner /><Outlet /></main>
      </div>
    </div>
  );
}
