const addDaysISO = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export type DueStatus = 'done' | 'overdue' | 'due_today' | 'due_soon' | 'upcoming';

/** Due date = acquisition date + the age in days your veterinarian set. */
export const vaccineDueDate = (acquisitionDate: string, dueDay: number) => addDaysISO(acquisitionDate, dueDay);
export function dueStatus(due: string, doneOn: string | null, today: string, leadDays: number): DueStatus {
  if (doneOn) return 'done'; if (due < today) return 'overdue'; if (due === today) return 'due_today';
  return due <= addDaysISO(today, leadDays) ? 'due_soon' : 'upcoming';
}
export interface Treatment { batch_id: string; product: string | null; record_date: string; withdrawal_days: number | null }
/** Withdrawal ends on last-treatment date + days. Selling is flagged through that date (conservative). */
export const withdrawalEnd = (recordDate: string, days: number) => addDaysISO(recordDate, days);
export function activeWithdrawals(ts: Treatment[], batchId: string, today: string) {
  return ts.filter(t => t.batch_id === batchId && t.withdrawal_days !== null && t.withdrawal_days > 0 && withdrawalEnd(t.record_date, t.withdrawal_days) >= today)
    .map(t => ({ product: t.product ?? 'treatment', endsOn: withdrawalEnd(t.record_date, t.withdrawal_days as number) }));
}
