import { ItemError } from "@/lib/items/model";
import { COUNTERS, RESTOCK_INSTRUCTION, STOCK_FIELDS } from "./template";
import { parseStockUuid } from "./model";

export const ORIGINAL_STOCK_FORM_ID = "00000000-0000-4000-8000-000000000040";
export type StockQuestion = {
  id: string; name: string; type: "quantity" | "boolean"; uom: string | null;
  note: string; required: boolean; itemId: string | null; baseId: string | null; productId?: string;
  unitMode?: "main" | "choice"; countUnits?: string[];
};
export type StockFormSection = { id: string; name: string; note: string; fields: StockQuestion[] };
export type StockFormInput = { name: string; active: boolean; sections: StockFormSection[] };
export type StockForm = StockFormInput & { id: string; revision: number; updatedAt: string };
export type StockAnswer = number | boolean | null | { quantity: number; unit: string };
export type StockFormEntry = {
  id: string; storeId: string; formId: string; revision: number; countedBy: string;
  answers: Record<string, StockAnswer>;
};
export type StockReference = { id: string; name: string; kind: "item" | "base" | "product"; unit: string; isActive?: boolean; units?: string[] };

export function stockQuestionReferenceId(field: StockQuestion, kind: StockReference["kind"]) {
  return { item: field.itemId, base: field.baseId, product: field.productId }[kind];
}

export function addStockCountUnits(form: StockForm, references: StockReference[]): StockForm {
  const byReference = new Map(references.map(reference => [`${reference.kind}:${reference.id}`, reference]));
  return { ...form, sections: form.sections.map(section => ({
    ...section, fields: section.fields.map(field => {
      if (field.unitMode !== "choice") return field;
      const key = field.productId ? `product:${field.productId}` : `item:${field.itemId}`;
      const reference = byReference.get(key);
      return { ...field, countUnits: [...new Set([...(field.uom ? [field.uom] : []), ...(reference?.units ?? [])])] };
    }),
  })) };
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ItemError(`${label} diperlukan`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) throw new ItemError(`${label} tidak valid`);
  return value.trim();
}
function key(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new ItemError("ID bagian atau pertanyaan tidak valid");
  return value;
}
export function parseFormRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new ItemError("Muat ulang formulir sebelum menyimpan");
  return value;
}
export function parseStockForm(value: unknown): StockFormInput {
  const input = object(value, "Formulir");
  if (typeof input.active !== "boolean") throw new ItemError("Status formulir tidak valid");
  if (!Array.isArray(input.sections) || !input.sections.length || input.sections.length > 20) throw new ItemError("Gunakan 1 sampai 20 bagian");
  const sectionIds = new Set<string>(), fieldIds = new Set<string>();
  const sections = input.sections.map((value): StockFormSection => {
    const section = object(value, "Bagian"), id = key(section.id);
    if (sectionIds.has(id)) throw new ItemError("ID bagian tidak boleh sama");
    sectionIds.add(id);
    if (!Array.isArray(section.fields) || section.fields.length > 200 || (input.active && !section.fields.length)) throw new ItemError("Setiap bagian pada formulir aktif harus memiliki pertanyaan");
    const fields = section.fields.map((value): StockQuestion => {
      const field = object(value, "Pertanyaan"), id = key(field.id);
      if (fieldIds.has(id)) throw new ItemError("Pertanyaan yang sama tidak boleh muncul dua kali");
      fieldIds.add(id);
      if (field.type !== "quantity" && field.type !== "boolean") throw new ItemError("Pilih angka atau Ya/Tidak");
      if (typeof field.required !== "boolean") throw new ItemError("Status wajib diisi tidak valid");
      const ref = (value: unknown) => value == null || value === "" ? null : text(value, "Referensi katalog", 200);
      const itemId = ref(field.itemId), baseId = ref(field.baseId), productId = ref(field.productId);
      if ([itemId, baseId, productId].filter(Boolean).length > 1) throw new ItemError("Pilih satu referensi katalog");
      if (productId && field.type !== "quantity") throw new ItemError("Hitungan Product harus menggunakan jawaban angka");
      const mode = field.unitMode;
      if (mode != null && ((mode !== "main" && mode !== "choice") || field.type !== "quantity" || !(itemId || productId))) {
        throw new ItemError("Pilih satuan dari Item atau Product yang dihitung");
      }
      return { id, name: text(field.name, "Nama pertanyaan", 200), type: field.type,
        uom: field.type === "quantity" ? text(field.uom, "Satuan", 40) : null,
        note: text(field.note ?? "", "Catatan", 300, false), required: field.required, itemId, baseId,
        ...(productId ? { productId } : {}), ...(mode ? { unitMode: mode } : {}) };
    });
    return { id, name: text(section.name, "Nama bagian", 100), note: text(section.note ?? "", "Instruksi", 1000, false), fields };
  });
  if (fieldIds.size > 200) throw new ItemError("Maksimal 200 pertanyaan per formulir");
  return { name: text(input.name, "Nama formulir", 100), active: input.active, sections };
}
export function parseFormEntry(value: unknown, form?: StockForm, managerName?: string): StockFormEntry {
  const input = object(value, "Data stock opname");
  const id = parseStockUuid(input.id, "ID pengiriman"), storeId = parseStockUuid(input.storeId, "Toko"), formId = parseStockUuid(input.formId, "Formulir");
  const revision = parseFormRevision(input.revision);
  if (managerName === undefined && !COUNTERS.includes(input.countedBy as typeof COUNTERS[number])) throw new ItemError("Pilih nama yang melakukan stock opname");
  const raw = object(input.answers, "Jawaban");
  if (!Object.keys(raw).length || Object.keys(raw).length > 200) throw new ItemError("Isi pertanyaan yang tersedia pada formulir");
  const answers: StockFormEntry["answers"] = {};
  for (const [id, answer] of Object.entries(raw)) {
    key(id);
    if (answer !== null && typeof answer === "object" && !Array.isArray(answer)) {
      const counted = answer as Record<string, unknown>;
      if (typeof counted.quantity !== "number" || !Number.isFinite(counted.quantity) || counted.quantity < 0 || counted.quantity > 1e12) {
        throw new ItemError("Jumlah hitungan tidak valid");
      }
      answers[id] = { quantity: counted.quantity, unit: text(counted.unit, "Satuan", 40) };
      continue;
    }
    if (answer !== null && typeof answer !== "boolean" && (typeof answer !== "number" || !Number.isFinite(answer) || answer < 0 || answer > 1e12)) throw new ItemError("Jawaban harus berupa angka, Ya/Tidak, atau kosong");
    answers[id] = answer as number | boolean | null;
  }
  if (form) {
    if (form.id !== formId || form.revision !== revision) throw new ItemError("Formulir berubah. Muat ulang formulir lalu periksa kembali isian.", 409);
    const fields = form.sections.flatMap(s => s.fields), ids = new Set(fields.map(f => f.id));
    if (Object.keys(answers).some(id => !ids.has(id))) throw new ItemError("Pertanyaan tidak ada pada formulir");
    for (const field of fields) {
      const answer = answers[field.id];
      if (answer == null) { if (field.required) throw new ItemError(`Isi ${field.name}`); }
      else if (typeof answer === "object") {
        if (field.unitMode !== "choice" || field.type !== "quantity" ||
            ![field.uom, ...(field.countUnits ?? [])].includes(answer.unit)) {
          throw new ItemError(`Satuan ${field.name} tidak valid`);
        }
      } else if (field.type === "boolean" ? typeof answer !== "boolean" : typeof answer !== "number") throw new ItemError(`Jawaban ${field.name} tidak valid`);
    }
  }
  if (!Object.values(answers).some(value => value !== null)) throw new ItemError("Isi setidaknya satu jawaban");
  // Catalogue choices are checked again against the saved form on submission.
  return { id, storeId, formId, revision, countedBy: managerName ?? input.countedBy as string, answers };
}
export function originalStockSections(): StockFormSection[] {
  return [
    { id: "prep", name: "Prep stock", note: "Untuk menentukan jumlah prep besok." },
    { id: "inventory", name: "Inventory stock", note: "Hitung dan isi sesuai satuan." },
    { id: "restock", name: "Perlu restock?", note: RESTOCK_INSTRUCTION },
  ].map(section => ({ ...section, fields: STOCK_FIELDS.filter(field => field.section === section.id).map(field => ({
    id: field.key, name: field.name, type: field.section === "restock" ? "boolean" : "quantity", uom: field.uom,
    note: field.note, required: true, itemId: null, baseId: null,
  })) }));
}
