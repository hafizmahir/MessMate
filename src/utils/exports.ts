import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';

export interface ReportExportOptions {
  filename: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  summaryLines?: { label: string; value: string }[];
}

export function exportReportToPDF(opts: ReportExportOptions): void {
  const doc = new jsPDF({ orientation: opts.headers.length > 6 ? 'landscape' : 'portrait' });

  doc.setFontSize(15);
  doc.setTextColor(23, 107, 80);
  doc.text(`MessMate — ${opts.title}`, 14, 16);

  if (opts.subtitle) {
    doc.setFontSize(9.5);
    doc.setTextColor(107, 114, 128);
    doc.text(opts.subtitle, 14, 22);
  }

  let startY = opts.subtitle ? 28 : 22;

  if (opts.summaryLines && opts.summaryLines.length > 0) {
    doc.setFontSize(9);
    doc.setTextColor(31, 41, 55);
    opts.summaryLines.forEach((line, idx) => {
      doc.text(`${line.label}: ${line.value}`, 14, startY + idx * 5);
    });
    startY += opts.summaryLines.length * 5 + 4;
  }

  autoTable(doc, {
    startY,
    head: [opts.headers],
    body: opts.rows.map((r) => r.map((c) => String(c ?? ''))),
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [23, 107, 80], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [247, 248, 250] },
  });

  doc.save(`${opts.filename}.pdf`);
}

export function exportReportToExcel(opts: ReportExportOptions): void {
  const sheetData: (string | number)[][] = [
    [`MessMate — ${opts.title}`],
    ...(opts.subtitle ? [[opts.subtitle]] : []),
    [],
    ...(opts.summaryLines ? opts.summaryLines.map((s) => [s.label, s.value]) : []),
    ...(opts.summaryLines && opts.summaryLines.length > 0 ? [[]] : []),
    opts.headers,
    ...opts.rows,
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  XLSX.utils.book_append_sheet(wb, ws, 'Report');
  XLSX.writeFile(wb, `${opts.filename}.xlsx`);
}
