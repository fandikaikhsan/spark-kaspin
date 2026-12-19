import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { Operation, OperationLine } from "./inventory-model";

type Ingredient = { kind: "item" | "product"; referenceId: string; quantity: number; factor: number };
type Recipe = { yieldQty: number; yieldFactor: number; ingredients: Ingredient[] };
type Contribution = { itemId: string; quantity: number };

function read<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`Could not load sale preview: ${result.error.message}`);
  return result.data;
}

export async function previewSaleDeductions(operation: Operation) {
  const db = getSupabaseAdmin();
  const source = read(await db.from("pos_transaction_items").select("line_number,item_code,item_name,quantity,returned_quantity")
    .eq("store_id", operation.storeId).eq("transaction_code", operation.sourceId).order("line_number")) ?? [];
  const lines: OperationLine[] = source.map((line) => ({
    key: String(line.line_number), name: line.item_name, quantity: Number(line.quantity), unit: "",
    context: Number(line.returned_quantity) > 0 ? `${line.item_code} · Return recorded in POS` : line.item_code,
  }));
  const issues = new Set<string>();
  const codes = [...new Set(source.map((line) => line.item_code))];
  if (!codes.length) return { lines, movements: [], issues: ["Waiting for Kasirpintar ticket lines."] };

  const offers = read(await db.from("menu_offerings").select("external_code,menu_id")
    .eq("store_id", operation.storeId).eq("channel", "in_store").in("external_code", codes)) ?? [];
  const menuIds = [...new Set(offers.map((offer) => offer.menu_id))];
  const menus = menuIds.length ? read(await db.from("menu_entries")
    .select("id,quantity,item_id,item_unit_id,product_id,product_unit_id")
    .in("id", menuIds)) ?? [] : [];
  const mapping = new Map(offers.map((offer) => [offer.external_code, menus.find((menu) => menu.id === offer.menu_id)]));
  const recipeCache = new Map<string, Contribution[]>();
  const factors = new Map<string, number>();

  async function expand(id: string, path = new Set<string>()): Promise<Contribution[]> {
    if (path.has(id)) throw new Error(`Circular recipe while expanding Product ${id}.`);
    const saved = recipeCache.get(id);
    if (saved) return saved;
    const row = read(await db.from("product_recipe_history").select("recipe")
      .eq("product_id", id).lte("saved_at", operation.effectiveAt)
      .order("saved_at", { ascending: false }).order("version", { ascending: false }).limit(1).maybeSingle());
    const recipe = row?.recipe as Recipe | undefined;
    if (!recipe) throw new Error(`No recipe version was recorded for Product ${id} at the time of the sale.`);
    const yieldMain = Number(recipe.yieldQty) * Number(recipe.yieldFactor);
    if (!(yieldMain > 0) || !Number.isFinite(yieldMain) || !recipe.ingredients?.length) {
      throw new Error(`Product ${id} has no usable recipe yield or ingredients.`);
    }
    const nextPath = new Set(path).add(id);
    const totals = new Map<string, number>();
    for (const entry of recipe.ingredients) {
      const quantity = Number(entry.quantity) * Number(entry.factor) / yieldMain;
      if (!(quantity > 0) || !Number.isFinite(quantity)) throw new Error(`Product ${id} has an invalid ingredient conversion.`);
      if (entry.kind === "item") {
        totals.set(entry.referenceId, (totals.get(entry.referenceId) ?? 0) + quantity);
      } else {
        for (const ingredient of await expand(entry.referenceId, nextPath)) {
          totals.set(ingredient.itemId, (totals.get(ingredient.itemId) ?? 0) + quantity * ingredient.quantity);
        }
      }
    }
    const expanded = [...totals].map(([itemId, quantity]) => ({ itemId, quantity }));
    recipeCache.set(id, expanded);
    return expanded;
  }

  const totals = new Map<string, number>();
  for (const line of source) {
    const menu = mapping.get(line.item_code);
    if (!menu) {
      issues.add(`Unmapped POS item: ${line.item_name} (${line.item_code}).`);
      continue;
    }
    if (Number(line.returned_quantity) > 0) issues.add(`Review the return for ${line.item_name}. The preview uses the sold quantity.`);
    try {
      const unitId = menu.item_unit_id ?? menu.product_unit_id;
      if (!unitId) throw new Error("Menu unit is missing.");
      let factor = factors.get(unitId);
      if (factor === undefined) {
        const unit = read(await db.from(menu.item_id ? "units" : "catalog_product_units").select("conversion").eq("id", unitId).maybeSingle());
        factor = Number(unit?.conversion ?? 0);
        if (!(factor > 0) || !Number.isFinite(factor)) throw new Error("Menu unit conversion is missing.");
        factors.set(unitId, factor);
      }
      const quantity = Number(line.quantity) * Number(menu.quantity) * factor;
      if (!Number.isFinite(quantity) || quantity < 0) throw new Error("Invalid sold quantity.");
      if (!quantity) continue;
      if (!menu.item_id && !menu.product_id) throw new Error("Menu catalogue link is missing.");
      const ingredients = menu.item_id ? [{ itemId: menu.item_id, quantity: 1 }] : await expand(menu.product_id);
      for (const ingredient of ingredients) {
        totals.set(ingredient.itemId, (totals.get(ingredient.itemId) ?? 0) + ingredient.quantity * quantity);
      }
    } catch (error) {
      issues.add(`${line.item_name}: ${error instanceof Error ? error.message : "Recipe could not be expanded."}`);
    }
  }

  const items = totals.size ? read(await db.from("items").select("id,name,base_uom").in("id", [...totals.keys()]).order("name").order("id")) ?? [] : [];
  const missing = items.length !== totals.size;
  if (missing) issues.add("Some raw Item records referenced by these recipes are missing.");
  return { lines, issues: [...issues], movements: items.map((item) => ({
    key: item.id, name: item.name, quantity: -(totals.get(item.id) ?? 0), unit: item.base_uom,
  })) };
}
