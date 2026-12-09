import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ItemError, type Item, type ItemInput, type ItemUnit } from "./model";

type ItemRow = {
  id: string; name: string; supplier: string | null; base_uom: Item["baseUom"]; purchase_price: number;
  purchase_qty: number; purchase_unit_id: string; updated_at: string;
  purchase_unit: { id: string; name: string; conversion: number };
  cost: number; is_active: boolean; used_at: string | null; main_unit_id: string;
  units: { id: string; name: string; conversion: number; is_active: boolean; used_at: string | null }[];
  notes: string; purchasing: {supplier:string;unit_id:string;quantity:number;price:number;position:number}[];
  category_id: string | null;
};

function databaseError(error: { code: string; message: string }): never {
  if (["PGRST205", "PGRST202", "42P01", "42883", "42703"].includes(error.code)) {
    throw new ItemError("Items database needs updating. Run npm.cmd run local:migrate for local Supabase, or apply the Items migrations in the Supabase SQL Editor.", 503);
  }
  if (error.code === "23503") throw new ItemError("This item or unit is used by another record and cannot be deleted or changed", 409);
  if (error.code === "23505") throw new ItemError(error.message.includes("items_pkey") ? "That item ID already exists. Choose a different ID or leave it blank to generate one." : "That unit name already exists for this item, including archived units", 409);
  if (error.code === "P0002") throw new ItemError("Item not found", 404);
  if (error.code === "40001") throw new ItemError("This item changed in another window. Reload before saving.", 409);
  if (error.code === "23514" || error.code === "22023") throw new ItemError(error.message);
  throw new ItemError(`Could not save or load items: ${error.message}`, 500);
}

export async function listItems(): Promise<Item[]> {
  const items: Item[] = [];
  // Do not silently truncate the catalog at Supabase's default 1,000-row limit.
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await getSupabaseAdmin().from("items")
      .select("id,name,category_id,supplier,notes,base_uom,purchase_price,purchase_qty,purchase_unit_id,updated_at,cost,is_active,used_at,main_unit_id,purchase_unit:units!items_purchase_unit_fk(id,name,conversion),units:units!units_item_id_fkey(id,name,conversion,is_active,used_at),purchasing:item_purchase_references!item_purchase_references_item_id_fkey(supplier,unit_id,quantity,price,position)")
      .order("name").order("id").range(offset, offset + 999);
    if (error) databaseError(error);
    for (const row of (data || []) as unknown as ItemRow[]) {
      if (!row.purchase_unit) throw new ItemError(`Purchase unit is missing for ${row.name}`, 500);
      items.push({
        id: row.id, name: row.name, categoryId: row.category_id, supplier: row.supplier || "", baseUom: row.base_uom,
        purchasePrice: Number(row.purchase_price), purchaseQuantity: Number(row.purchase_qty),
        purchaseUnitId: row.purchase_unit_id, purchaseUnitName: row.purchase_unit.name,
        purchaseConversion: Number(row.purchase_unit.conversion), updatedAt: row.updated_at,
        cost: Number(row.cost), isActive: row.is_active, mainUnitLocked: Boolean(row.used_at), canDelete: !row.used_at,
        notes:row.notes, purchasing:row.purchasing.sort((a,b)=>a.position-b.position).map(reference=>({supplier:reference.supplier,unitName:row.units.find(unit=>unit.id===reference.unit_id)?.name||"",quantity:Number(reference.quantity),price:Number(reference.price)})),
        units: row.units.map((unit): ItemUnit => ({ id: unit.id, name: unit.name, conversion: Number(unit.conversion), isActive: unit.is_active, isMain: unit.id === row.main_unit_id, used: Boolean(unit.used_at) }))
          .sort((a,b) => Number(Boolean(b.isMain)) - Number(Boolean(a.isMain)) || a.name.localeCompare(b.name)),
      });
    }
    if (!data || data.length < 1000) return items;
  }
}

export async function setItemActive(id: string, isActive: boolean): Promise<void> {
  const { error } = await getSupabaseAdmin().rpc("set_inventory_item_active", { p_id: id, p_active: isActive });
  if (error) databaseError(error);
}

export async function saveItem(id: string | null, input: ItemInput): Promise<string> {
  const functionName = input.categoryId === undefined ? "save_inventory_item" : "save_inventory_item_with_category";
  const { data, error } = await getSupabaseAdmin().rpc(functionName, { p_id: id, p_input: input });
  if (error) databaseError(error);
  return data as string;
}

export async function deleteItem(id: string): Promise<void> {
  const { error } = await getSupabaseAdmin().rpc("delete_inventory_item", { p_id: id });
  if (error) databaseError(error);
}
