import PDFDocument from "pdfkit";
import type { BranchDaySummaryV1, BranchRangeSummaryV1 } from "@super-restaurant/shared-types";

export interface PdfOptions {
  readonly compress?: boolean;
}

type PdfDoc = InstanceType<typeof PDFDocument>;

const EM_DASH = "\u2014";

// Money columns keep their integer minor-unit value; the header names the unit so no
// formatting can reintroduce floats or thousands separators.
const TABLE_HEADERS = [
  "ventas - importe (centavos)",
  "propinas - importe (centavos)",
  "pagos",
  "ordenes pagadas",
  "ticket promedio - importe (centavos)",
] as const;
const TABLE_WIDTHS = [28, 29, 8, 16, 36] as const;

export async function serializeRangePdf(
  summary: BranchRangeSummaryV1,
  options?: PdfOptions,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margin: 40,
    compress: options?.compress ?? true,
    info: { Title: `Resumen del periodo ${summary.from} - ${summary.to}`, Creator: "superRestaurant" },
  });
  const output = collectOutput(doc);

  renderCover(doc, summary);
  for (const day of summary.days) {
    renderDay(doc, day);
  }
  doc.addPage();
  renderRangeTotals(doc, summary);
  doc.end();

  return output;
}

function collectOutput(doc: PdfDoc): Promise<Buffer> {
  const chunks: Buffer[] = [];
  return new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}

function renderCover(doc: PdfDoc, summary: BranchRangeSummaryV1): void {
  doc.font("Helvetica-Bold").fontSize(24).text("Resumen del periodo");
  doc.moveDown(1);
  doc.font("Helvetica").fontSize(12);
  doc.text(`Sucursal: ${summary.scope.branchId}`);
  doc.text(`Rango: ${summary.from} - ${summary.to}`);
  doc.text(`Zona horaria: ${summary.timeZone}`);
  doc.text(`Moneda: ${summary.currency}`);
  doc.text(`Generado: ${new Date().toISOString()}`);
}

function renderDay(doc: PdfDoc, day: BranchDaySummaryV1): void {
  doc.font("Helvetica-Bold").fontSize(12).text(`Dia ${day.date}`);
  doc.moveDown(0.3);
  const row = [
    String(day.totals.salesMinor),
    String(day.totals.tipsMinor),
    String(day.totals.paymentCount),
    String(day.ordersPaid.count),
    minorOrDash(day.ordersPaid.averageMinor),
  ];
  renderTable(doc, tableLines([row]));
  doc.moveDown(0.8);
}

function renderRangeTotals(doc: PdfDoc, summary: BranchRangeSummaryV1): void {
  doc.font("Helvetica-Bold").fontSize(14).text("Totales del rango");
  doc.moveDown(0.3);
  const row = [
    String(summary.totals.salesMinor),
    String(summary.totals.tipsMinor),
    String(summary.totals.paymentCount),
    String(summary.totals.ordersPaid),
    minorOrDash(summary.totals.averageMinor),
  ];
  renderTable(doc, tableLines([row]));
}

function minorOrDash(value: number | null | undefined): string {
  return value === undefined || value === null ? EM_DASH : String(value);
}

function tableLines(rows: readonly (readonly string[])[]): readonly string[] {
  const format = (cells: readonly string[], rightAlign: boolean): string =>
    cells.map((cell, index) => {
      const width = TABLE_WIDTHS[index] ?? 0;
      const clipped = cell.length > width ? cell.slice(0, width) : cell;
      return rightAlign ? clipped.padStart(width) : clipped.padEnd(width);
    }).join("  ");
  return [format(TABLE_HEADERS, false), ...rows.map((row) => format(row, true))];
}

function renderTable(doc: PdfDoc, lines: readonly string[]): void {
  doc.fontSize(9);
  lines.forEach((line, index) => {
    doc.font(index === 0 ? "Courier-Bold" : "Courier").text(line, { lineGap: 1 });
  });
}
