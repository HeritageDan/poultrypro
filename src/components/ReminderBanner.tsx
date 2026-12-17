import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { dueStatus, vaccineDueDate } from '../lib/finance';
import { today } from '../lib/format';
import { getFarmSnapshot, subscribeSync } from '../lib/offline';
import { Alert } from './ui';

interface Row { vaccine: string; due_day: number; code: string; acquisition_date: string }

export default function ReminderBanner() {
  const { farmId, role, reminderDays } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);

  const load = useCallback(async () => {
    if (!farmId) return;
    try {
      const snap = await getFarmSnapshot(farmId, role, { preferFresh: false });
      const active = new Map(snap.batches.filter(b => b.status === 'active').map(b => [b.id, b]));
      setRows(
        snap.vaccination_schedules
          .filter(v => !v.done_on && active.has(v.batch_id))
          .map(v => {
            const b = active.get(v.batch_id)!;
            return { vaccine: v.vaccine, due_day: v.due_day, code: b.code, acquisition_date: b.acquisition_date };
          }),
      );
    } catch {
      // Ignore transient load error
    }
  }, [farmId, role]);

  useEffect(() => {
    void load();
    return subscribeSync(() => void load());
  }, [load]);

  const st = rows.map(r => {
    const due = vaccineDueDate(r.acquisition_date, r.due_day);
    return { ...r, due, s: dueStatus(due, null, today(), reminderDays) };
  });
  const over = st.filter(x => x.s === 'overdue');
  const soon = st.filter(x => x.s === 'due_today' || x.s === 'due_soon');
  if (!over.length && !soon.length) return null;
  return (
    <div className="no-print mb-4">
      <Alert kind={over.length ? 'error' : 'warn'}>
        <Link to="/health" className="underline">
          {over.length > 0 && `${over.length} vaccination${over.length > 1 ? 's' : ''} overdue (${over.slice(0, 2).map(x => `${x.vaccine}, ${x.code}`).join('; ')}). `}
          {soon.length > 0 && `${soon.length} due within ${reminderDays} days.`}
        </Link>
      </Alert>
    </div>
  );
}
