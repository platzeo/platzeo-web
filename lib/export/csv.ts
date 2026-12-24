/** A CSV download for Excel: semicolons, UTF-8 with a mark, CRLF, and no cell that runs as a formula. */
import { csvCell } from "@/app/api/admin/guests/_lib/export-format";

export type CsvValue = string | number | null | undefined;

export const csvText = (rows: readonly (readonly CsvValue[])[]): string =>
  `\uFEFF${rows.map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`;

export const csvFile = (name: string, rows: readonly (readonly CsvValue[])[]): Response =>
  new Response(csvText(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
