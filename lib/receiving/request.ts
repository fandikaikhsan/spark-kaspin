import { ItemError } from "@/lib/items/model";
import { MAX_RECEIVING_NOTE_LENGTH, MAX_RECEIVING_PHOTO_BYTES, RECEIVING_PHOTOS, parseReceiving, parseReceivingRupiah, type ReceivingDetails, type ReceivingPhoto } from "./model";

export async function readPricedReceiving(request: Request, managerName?: string) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new ItemError("Kirim formulir dari halaman toko ini.", 403);
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data;")) throw new ItemError("Gunakan formulir penerimaan dengan foto nota dan barang.", 415);
  const limit = 2 * MAX_RECEIVING_PHOTO_BYTES + 128_000;
  if (Number(request.headers.get("content-length")) > limit) throw new ItemError("Formulir terlalu besar.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new ItemError("Formulir penerimaan kosong.");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new ItemError("Formulir terlalu besar.", 413);
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }
  let form: FormData;
  let body: unknown;
  try {
    form = await new Response(new Blob(chunks), { headers: { "Content-Type": contentType } }).formData();
    body = JSON.parse(String(form.get("receiving") ?? ""));
  } catch {
    throw new ItemError("Formulir tidak valid. Coba kirim kembali.");
  }
  const input = parseReceiving(body, managerName);
  const raw = body as { supplier?: unknown; note?: unknown; shipping?: unknown; tax?: unknown; lines: { lineTotal?: unknown }[] };
  const supplier = typeof raw.supplier === "string" ? raw.supplier.trim() || null : null;
  if ((supplier?.length ?? 0) > 120) throw new ItemError("Nama pemasok maksimal 120 karakter.");
  const note = typeof raw.note === "string" ? raw.note.trim() || null : null;
  if (raw.note != null && typeof raw.note !== "string") throw new ItemError("Catatan harus berupa teks.");
  if ((note?.length ?? 0) > MAX_RECEIVING_NOTE_LENGTH) throw new ItemError(`Catatan maksimal ${MAX_RECEIVING_NOTE_LENGTH} karakter.`);
  const shipping = raw.shipping == null || (typeof raw.shipping === "string" && !raw.shipping.trim()) ? null : parseReceivingRupiah(raw.shipping, "Ongkir");
  const tax = raw.tax == null ? null : parseReceivingRupiah(raw.tax, "Pajak");
  const lineTotals = raw.lines.map((row, index) => parseReceivingRupiah(row.lineTotal, `Total harga baris ${index + 1}`));
  async function readPhoto(kind: ReceivingPhoto): Promise<Uint8Array> {
    const file = form.get(kind);
    const label = RECEIVING_PHOTOS[kind];
    if (!file || typeof file === "string" || file.type !== "image/jpeg" || file.size < 5) throw new ItemError(`Tambahkan foto ${label.toLowerCase()}.`);
    if (file.size > MAX_RECEIVING_PHOTO_BYTES) throw new ItemError(`Foto ${label.toLowerCase()} terlalu besar.`, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new ItemError(`Foto ${label.toLowerCase()} tidak valid.`);
    return bytes;
  }
  const [receipt, goods] = await Promise.all([readPhoto("receipt"), readPhoto("goods")]);
  if (Buffer.from(receipt).equals(goods)) throw new ItemError("Gunakan foto yang berbeda untuk nota dan barang.");
  const details: ReceivingDetails = { supplier, note, shipping, tax, lineTotals, photos: { receipt, goods } };
  return { input, details };
}
