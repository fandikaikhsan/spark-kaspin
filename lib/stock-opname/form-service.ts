import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ItemError } from "@/lib/items/model";
import { parseStockForm, type StockForm, type StockFormEntry, type StockFormInput, type StockReference } from "./forms";

export function stockFormError(error: { code?: string; message: string }): never {
  if (["PGRST202", "PGRST205", "42P01", "42703", "42883"].includes(error.code || "")) throw new ItemError("Stock opname forms need their database migration. Run npm.cmd run local:migrate for local Supabase.", 503);
  if (error.code === "40001") throw new ItemError("Formulir berubah. Muat ulang formulir lalu periksa kembali isian.", 409);
  if (error.code === "P0002") throw new ItemError("Formulir tidak tersedia atau sudah dihapus.", 404);
  if (error.code === "23505") throw new ItemError("Nama formulir atau ID pengiriman sudah digunakan. Muat ulang dan periksa kembali.", 409);
  if (error.code === "23503") throw new ItemError("Referensi Item/Base berubah. Periksa kembali formulir.", 409);
  if (["23514", "22023"].includes(error.code || "")) throw new ItemError(error.message);
  throw new ItemError(`Stock opname gagal diproses: ${error.message}`, 500);
}
type Row = { id: string; name: string; active: boolean; revision: number; updated_at: string;
  sections: { id: string; name: string; note: string; position: number;
    fields: { id: string; name: string; answer_type: "quantity" | "boolean"; uom: string | null; note: string; required: boolean; item_id: string | null; base_id: string | null; position: number }[] }[] };
const selection = "id,name,active,revision,updated_at,sections:stock_opname_form_sections(id,name,note,position,fields:stock_opname_form_fields!stock_opname_form_fields_section_fk(id,name,answer_type,uom,note,required,item_id,base_id,position))";
function fromRow(row: Row): StockForm {
  return { id: row.id, name: row.name, active: row.active, revision: row.revision, updatedAt: row.updated_at,
    sections: [...row.sections].sort((a,b)=>a.position-b.position).map(section=>({id:section.id,name:section.name,note:section.note,
      fields:[...section.fields].sort((a,b)=>a.position-b.position).map(field=>({id:field.id,name:field.name,type:field.answer_type,uom:field.uom,note:field.note,required:field.required,itemId:field.item_id,baseId:field.base_id}))})) };
}
export async function listStockForms(activeOnly = false): Promise<StockForm[]> {
  const forms: StockForm[] = [];
  for (let offset=0;;offset+=100) {
    let query = getSupabaseAdmin().from("stock_opname_forms").select(selection).is("deleted_at", null).order("name").order("id").range(offset,offset+99);
    if (activeOnly) query = query.eq("active",true);
    const {data,error}=await query;
    if(error)stockFormError(error);
    forms.push(...((data || []) as unknown as Row[]).map(fromRow));
    if(!data || data.length<100)return forms;
  }
}
export async function getStockForm(id: string): Promise<StockForm> {
  const {data,error}=await getSupabaseAdmin().from("stock_opname_forms").select(selection).eq("id",id).is("deleted_at",null).maybeSingle();
  if(error)stockFormError(error);
  if(!data)throw new ItemError("Form not found",404);
  return fromRow(data as unknown as Row);
}
export async function saveStockForm(id: string | null, revision: number | null, input: StockFormInput): Promise<StockForm> {
  const {data,error}=await getSupabaseAdmin().rpc("save_stock_opname_form",{p_id:id,p_revision:revision,p_input:parseStockForm(input)});
  if(error)stockFormError(error);
  return getStockForm(data as string);
}
export async function deleteStockForm(id: string, revision: number): Promise<void> {
  const {error}=await getSupabaseAdmin().rpc("delete_stock_opname_form",{p_id:id,p_revision:revision});
  if(error)stockFormError(error);
}
export async function stockFormReferences(): Promise<StockReference[]> {
  const result=await Promise.all((["items","bases"] as const).map(async table=>{
    const rows: StockReference[]=[];
    for(let offset=0;;offset+=1000){
      const {data,error}=await getSupabaseAdmin().from(table).select(table==="items"?"id,name,base_uom,is_active":"id,name,base_uom").order("name").order("id").range(offset,offset+999);
      if(error)stockFormError(error);
      rows.push(...((data||[]) as unknown as {id:string;name:string;base_uom:string;is_active?:boolean}[]).map(row=>({id:row.id,name:row.name,kind:table==="items"?"item" as const:"base" as const,unit:row.base_uom,...(table==="items"?{isActive:row.is_active}:{})})));
      if(!data || data.length<1000)return rows;
    }
  }));
  return result.flat();
}
export async function saveFormEntry(input: StockFormEntry, submittedBy: string): Promise<{ id: string; replayed: boolean }> {
  const {data,error}=await getSupabaseAdmin().rpc("submit_stock_opname_form",{p_id:input.id,p_form:input.formId,p_revision:input.revision,p_store:input.storeId,p_counter:input.countedBy,p_submitter:submittedBy,p_answers:input.answers});
  if(error)stockFormError(error);
  return data as {id:string;replayed:boolean};
}
