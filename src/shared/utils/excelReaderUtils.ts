import ExcelJS from "exceljs";

const LEGACY_XLS_ERROR =
  "Formato .xls legacy (Excel 97-2003) non supportato: apri il file con Excel e salvalo come .xlsx.";

function isLegacyBiff8Header(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  );
}

export function extractExcelCellValue(value: unknown): string | number | boolean {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const dd = String(value.getUTCDate()).padStart(2, "0");
    const mm = String(value.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = value.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if ("richText" in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
        .join("");
    }
    if ("result" in obj) {
      return extractExcelCellValue(obj.result);
    }
    if ("text" in obj && typeof obj.text === "string") {
      return obj.text;
    }
    if ("error" in obj) {
      return "";
    }
  }
  return String(value);
}

export async function loadExcelWorkbook(
  data: ArrayBuffer | Uint8Array,
  filename?: string
): Promise<ExcelJS.Workbook> {
  if (filename && /\.xls$/i.test(filename.trim())) {
    throw new Error(LEGACY_XLS_ERROR);
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (isLegacyBiff8Header(bytes)) {
    throw new Error(LEGACY_XLS_ERROR);
  }
  const workbook = new ExcelJS.Workbook();
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  await workbook.xlsx.load(buffer as ArrayBuffer);
  return workbook;
}

export function worksheetToMatrix(worksheet: ExcelJS.Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const rawValues = Array.isArray(row.values) ? row.values : [];
    const normalized: unknown[] = [];
    let hasNonEmptyCell = false;

    for (let c = 1; c < rawValues.length; c++) {
      const cellVal = extractExcelCellValue(rawValues[c]);
      normalized.push(cellVal);
      if (!hasNonEmptyCell && String(cellVal).trim() !== "") {
        hasNonEmptyCell = true;
      }
    }

    if (hasNonEmptyCell) {
      rows.push(normalized);
    }
  });
  return rows;
}
