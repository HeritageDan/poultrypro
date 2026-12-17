import type { Cell, Kind, Table } from '../lib/analytics';
import { downloadCsv, downloadXlsx } from '../lib/exporters';
import { fcfa, int, pct } from '../lib/format';
import { btnGhost, Card } from './ui';

const show = (v: Cell, k: Kind) => v === null ? '-' : typeof v === 'string' ? v : k === 'int' ? int(v) : k === 'money' ? fcfa(v) : k === 'pct' ? pct(v) : k === 'kg' ? `${v.toFixed(1)} kg` : k === 'dec' ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v);
export function TableView({ table, limit = 300 }: { table: Table; limit?: number }) {
  return (<div className="space-y-2">
    <div className="no-print flex items-center gap-2"><span className="text-sm text-slate-500">{table.rows.length} rows</span><button className={btnGhost} disabled={!table.rows.length} onClick={() => downloadCsv(table)}>Export CSV</button>
      <button className={btnGhost} disabled={!table.rows.length} onClick={() => void downloadXlsx(table)}>Export Excel</button></div>
    <Card className="overflow-x-auto p-0"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr>{table.cols.map(c => <th key={c.label} className="px-3 py-2">{c.label}</th>)}</tr></thead><tbody>
      {table.rows.slice(0, limit).map((r, i) => <tr key={i} className="border-t">{r.map((v, j) => <td key={j} className={`whitespace-nowrap px-3 py-2 ${typeof v === 'number' && v < 0 ? 'text-red-700' : ''}`}>{show(v, table.cols[j].kind)}</td>)}</tr>)}
      {table.rows.length === 0 && <tr><td colSpan={table.cols.length} className="px-3 py-4 text-slate-500">No data for these filters.</td></tr>}</tbody></table></Card>
    {table.rows.length > limit && <p className="text-xs text-slate-500">Showing the first {limit} rows. Exports include all rows.</p>}</div>);
}
