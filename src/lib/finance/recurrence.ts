/** Dates of a weekly/monthly recurring expense from start up to `until` (inclusive), capped at max. Month-end days are clamped (Jan 31 -> Feb 28). */
export function occurrences(start: string, rule: 'weekly' | 'monthly', until: string, max = 60): string[] {
  const [y, m, d] = start.split('-').map(Number); const out: string[] = [];
  for (let i = 0; i < max; i++) {
    const dt = rule === 'weekly' ? new Date(Date.UTC(y, m - 1, d + 7 * i)) : new Date(Date.UTC(y, m - 1 + i, Math.min(d, new Date(Date.UTC(y, m + i, 0)).getUTCDate())));
    const s = dt.toISOString().slice(0, 10); if (s > until) break; out.push(s);
  }
  return out;
}
