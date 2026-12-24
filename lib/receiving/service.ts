import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ItemError } from "@/lib/items/model";
import { receivingReference, type Receiving, type ReceivingDetails, type ReceivingInput, type ReceivingItem, type ReceivingPhoto, type ReceivingResult } from "./model";

function databaseError(error: { code: string; message: string }): never {
  if (["PGRST202", "PGRST205", "42P01", "42703", "42883"].includes(error.code)) throw new ItemError("Receiving belum terpasang. Jalankan npm.cmd run local:migrate untuk database lokal.", 503);
  if (error.code === "23505") throw new ItemError("Penerimaan ini sudah tersimpan dengan isian berbeda. Periksa riwayat sebelum mengisi ulang.", 409);
  if (["23503", "P0002", "40001"].includes(error.code)) throw new ItemError("Data barang atau satuannya berubah. Muat ulang halaman dan periksa kembali jumlah serta satuannya.", 409);
  if (["23514", "22023"].includes(error.code)) throw new ItemError("Periksa toko, nama penerima, barang, dan jumlah yang diterima.");
  throw new ItemError(`Receiving gagal diproses: ${error.message}`, 500);
}
export async function listReceivingItems(): Promise<ReceivingItem[]> {
  const items: ReceivingItem[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await getSupabaseAdmin().from("items").select("id,name,base_uom,updated_at,purchase_unit:units!items_purchase_unit_fk(name),units:units!units_item_id_fkey(name,is_active)").eq("is_active", true)
      .order("name").order("id").range(offset, offset + 999);
    if (error) databaseError(error);
    for (const row of (data || []) as unknown as { id: string; name: string; base_uom: ReceivingItem["baseUom"]; updated_at: string; purchase_unit: { name: string }; units: { name: string; is_active: boolean }[] }[]) {
      if (!row.purchase_unit) throw new ItemError(`Satuan pembelian belum diatur untuk ${row.name}`, 409);
      const units = row.units.map(unit => ({ name: unit.name, isActive: unit.is_active }));
      items.push({ id: row.id, name: row.name, baseUom: row.base_uom, purchaseUnitName: units.find(unit=>unit.isActive && unit.name===row.purchase_unit.name)?.name || row.base_uom, updatedAt: row.updated_at, units });
    }
    if (!data || data.length < 1000) return items;
  }
}
export async function saveReceiving(input: ReceivingInput, submittedBy: string, details?: ReceivingDetails): Promise<ReceivingResult> {
  // Unit/name snapshots come from locked catalog rows inside the database, never the client.
  const args = { p_id: input.id, p_store: input.storeId, p_receiver: input.receivedBy, p_submitted_by: submittedBy, p_lines: input.lines };
  const db = getSupabaseAdmin();
  const { data, error } = details ? await db.rpc("submit_priced_receiving", {
    ...args, p_lines: input.lines.map((line, index) => ({ ...line, lineTotal: details.lineTotals[index] })),
    p_supplier: details.supplier, p_note: details.note, p_shipping: details.shipping, p_tax: details.tax,
    p_receipt_base64: Buffer.from(details.photos.receipt).toString("base64"),
    p_goods_base64: Buffer.from(details.photos.goods).toString("base64"),
  }) : await db.rpc("submit_receiving", args);
  if (error) databaseError(error);
  const result = data as { id: string; replayed: boolean; referenceNumber?: string };
  return { id: result.id, replayed: result.replayed, ...(result.referenceNumber ? { reference: receivingReference(result.referenceNumber) } : {}) };
}
export async function listReceivings(storeId?: string): Promise<Receiving[]> {
  let query = getSupabaseAdmin().from("receivings").select("id,reference_number,store_id,received_by,received_at,supplier,note,shipping_amount,tax_amount,photos:receiving_photos(kind),lines:receiving_lines(line_number,item_id,item_name,quantity,received_uom,base_uom,received_conversion,line_total)")
    .order("received_at", { ascending: false }).order("id", { ascending: false }).limit(10);
  if (storeId) query = query.eq("store_id", storeId);
  const { data, error } = await query;
  if (error) databaseError(error);
  type Row = { id: string; reference_number: number; store_id: string; received_by: string; received_at: string; supplier: string | null; note: string | null; shipping_amount: number | null; tax_amount: number | null; photos: { kind: ReceivingPhoto }[];
    lines: { line_number: number; item_id: string; item_name: string; quantity: number | string; received_uom: string; base_uom: string; received_conversion: number; line_total: number | null }[] };
  return ((data || []) as unknown as Row[]).map((row) => ({ id: row.id, reference: receivingReference(row.reference_number), storeId: row.store_id, receivedBy: row.received_by, receivedAt: row.received_at,
    supplier: row.supplier ?? undefined, note: row.note ?? undefined, shipping: row.shipping_amount == null ? undefined : Number(row.shipping_amount),
    tax: row.tax_amount == null ? undefined : Number(row.tax_amount), photos: row.photos.map((photo) => photo.kind),
    lines: [...row.lines].sort((a, b) => a.line_number - b.line_number).map((line) => ({ itemId: line.item_id, name: line.item_name, quantity: Number(line.quantity), uom: line.received_uom,
      ...(line.line_total == null ? {} : { total: Number(line.line_total), mainUnitCost: Number(line.line_total) / (Number(line.quantity) * Number(line.received_conversion)), mainUnit: line.base_uom }) })) }));
}

export async function getReceivingPhoto(id: string, kind: ReceivingPhoto): Promise<Uint8Array<ArrayBuffer>> {
  const { data, error } = await getSupabaseAdmin().from("receiving_photos").select("jpeg").eq("receiving_id", id).eq("kind", kind).maybeSingle();
  if (error) databaseError(error);
  if (!data) throw new ItemError("Foto tidak ditemukan.", 404);
  return new Uint8Array(Buffer.from((data.jpeg as string).slice(2), "hex"));
}
