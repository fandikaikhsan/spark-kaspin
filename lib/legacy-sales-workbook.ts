import type { Row } from "read-excel-file/node";

const OLE_SIGNATURE = Buffer.from("d0cf11e0a1b11ae1", "hex");

export async function readLegacySalesWorkbook(bytes: Buffer, rowLimit = 25_002) {
  if (!bytes.subarray(0, OLE_SIGNATURE.length).equals(OLE_SIGNATURE)) throw new Error("Expected a legacy Excel workbook.");
  const { read, utils } = await import("xlsx");
  const workbook = read(bytes, {
    type: "buffer", cellDates: true, cellFormula: false, cellHTML: false, cellText: false, bookVBA: false, sheetRows: rowLimit,
  });
  return workbook.SheetNames.map((sheet) => {
    const table = workbook.Sheets[sheet];
    const fullRange = table["!fullref"];
    if (typeof fullRange === "string" && utils.decode_range(fullRange).e.r >= rowLimit) throw new Error("The workbook exceeds the row limit.");
    return { sheet, data: utils.sheet_to_json<Row>(table, { header: 1, raw: true, defval: null, blankrows: false }) };
  });
}
