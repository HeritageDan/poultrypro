import { describe, it, expect } from 'vitest';
import * as f from '../src/lib/finance';
describe('vaccination reminders', () => {
  it('computes due date from batch start', () => expect(f.vaccineDueDate('2026-12-01', 7)).toBe('2026-12-08'));
  it('statuses', () => {
    const t = '2026-12-16';
    expect(f.dueStatus('2026-12-10', null, t, 3)).toBe('overdue'); expect(f.dueStatus('2026-12-16', null, t, 3)).toBe('due_today'); expect(f.dueStatus('2026-12-19', null, t, 3)).toBe('due_soon');
    expect(f.dueStatus('2026-12-20', null, t, 3)).toBe('upcoming'); expect(f.dueStatus('2026-12-10', '2026-12-11', t, 3)).toBe('done'); expect(f.dueStatus('2026-12-17', null, t, 0)).toBe('upcoming');
  });
});
describe('withdrawal periods', () => {
  const ts: f.Treatment[] = [{ batch_id: 'B', product: 'X', record_date: '2026-12-13', withdrawal_days: 5 }, { batch_id: 'B', product: 'Y', record_date: '2026-12-01', withdrawal_days: 3 }, { batch_id: 'C', product: 'Z', record_date: '2026-12-15', withdrawal_days: 7 }, { batch_id: 'B', product: 'V', record_date: '2026-12-15', withdrawal_days: null }];
  it('flags only active periods for that batch', () => expect(f.activeWithdrawals(ts, 'B', '2026-12-16')).toEqual([{ product: 'X', endsOn: '2026-12-18' }]));
  it('is flagged through the end date and clear the day after', () => { expect(f.activeWithdrawals(ts, 'B', '2026-12-18')).toHaveLength(1); expect(f.activeWithdrawals(ts, 'B', '2026-12-19')).toHaveLength(0); });
});
