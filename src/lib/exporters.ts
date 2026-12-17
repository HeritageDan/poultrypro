import type { Table } from './analytics';

const csvCell = (v: string | number | null) => {
  if (v === null) return ''; let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection from user-entered text
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (t: Table) => '\uFEFF' + [t.cols.map(c => csvCell(c.label)).join(','), ...t.rows.map(r => r.map(csvCell).join(','))].join('\r\n');

const fmt: Record<string, string | undefined> = { int: '#,##0', money: '#,##0', pct: '0.00', dec: '#,##0.00', kg: '#,##0.0' };
export function toXlsxRows(t: Table) {
  return [t.cols.map(c => ({ value: c.label, fontWeight: 'bold' as const })), ...t.rows.map(r => r.map((v, i) => {
    if (v === null) return null; const k = t.cols[i].kind;
    return typeof v === 'number' ? { value: v, type: Number, format: fmt[k] } : { value: v, type: String }; }))];
}
function save(blob: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const downloadCsv = (t: Table) => save(new Blob([toCsv(t)], { type: 'text/csv;charset=utf-8' }), `poultrypro-${slug(t.title)}.csv`);
export async function downloadXlsx(t: Table) {
  const { default: write } = await import('write-excel-file/browser');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (write as any)(toXlsxRows(t), { sheet: t.title.slice(0, 30) }).toFile(`poultrypro-${slug(t.title)}.xlsx`);
}
