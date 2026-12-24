export async function readSalesCsv(file: File) {
  const data = new Uint8Array(await file.arrayBuffer());
  const encoding = data[0] === 0xff && data[1] === 0xfe ? "utf-16le"
    : data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(data);
}

export function salesCsvRows(source: string) {
  const records: string[][] = [];
  const input = source.replace(/^\uFEFF/, "");
  const header = input.trimStart().split(/\r?\n/, 1)[0].replace(/"(?:[^"]|"")*"/g, "");
  const delimiter = header.includes("\t") ? "\t" : header.includes(";") ? ";" : ",";
  let record: string[] = [], field = "", quoted = false, closed = false;
  for (let i = 0; i <= input.length; i++) {
    const char = input[i] ?? "\n";
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === delimiter || char === "\r" || char === "\n") {
      record.push(field.trim());
      field = ""; closed = false;
      if (char === delimiter) continue;
      if (char === "\r" && input[i + 1] === "\n") i++;
      if (record.some(Boolean)) records.push(record);
      record = [];
    } else if (char === '"' && !field.length && !closed) quoted = true;
    else if (char === '"' || closed) throw new Error("The CSV contains invalid quoting.");
    else field += char;
  }
  if (quoted) throw new Error("The CSV contains an unfinished quoted field.");
  return records;
}
