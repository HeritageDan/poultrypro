import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BatchReport } from './finance';
import { reportNotes, reportSections } from './reportRows';

type Doc = jsPDF & { lastAutoTable?: { finalY: number } };
export interface PdfMeta { farm: string; status: string; generatedAt: string }

export function buildReportPdf(r: BatchReport, m: PdfMeta): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }) as Doc; const W = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text('PoultryPro - Batch Financial Report', 14, 16);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(`${m.farm}`, 14, 23); doc.text(`Batch ${r.batch.code} - ${r.batch.name}`, 14, 28); doc.text(`Batch status: ${m.status}   Generated: ${m.generatedAt}`, 14, 33);
  let y = 38;
  if (r.provisional || m.status !== 'completed') { doc.setTextColor(180, 83, 9); doc.setFont('helvetica', 'bold'); doc.text('PROVISIONAL: some birds are unsold/reserved or the batch is not closed.', 14, y); doc.setTextColor(0); doc.setFont('helvetica', 'normal'); y += 5; }
  for (const s of reportSections(r)) {
    autoTable(doc, { startY: y + 2, head: [[s.title, '']], body: s.rows.map(([a, b]) => [a, b]), theme: 'grid', styles: { fontSize: 9 }, headStyles: { fillColor: [6, 95, 70] },
      columnStyles: { 0: { cellWidth: 100 }, 1: { halign: 'right' } },
      didParseCell: d => { if (d.section === 'body') { const t = s.rows[d.row.index][2]; if (t === 'bold') d.cell.styles.fontStyle = 'bold'; if (t === 'bad' && d.column.index === 1) d.cell.styles.textColor = [185, 28, 28]; } } });
    y = (doc.lastAutoTable?.finalY ?? y) + 4;
  }
  const block = (title: string, lines: string[]) => {
    if (y > 245) { doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text(title, 14, y + 4); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); y += 9;
    for (const l of lines) { const parts = doc.splitTextToSize(`- ${l}`, W - 28) as string[]; if (y + parts.length * 4 > 285) { doc.addPage(); y = 16; } doc.text(parts, 14, y); y += parts.length * 4 + 1; }
  };
  if (r.warnings.length) block('Warnings', r.warnings);
  block('Definitions', reportNotes);
  return doc;
}
