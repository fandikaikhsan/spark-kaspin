import { ItemError } from "@/lib/items/model";
import type { Category } from "@/lib/products/model";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export type CategoryScope = "item" | "product";
const tables = { item: "item_categories", product: "product_categories" } as const;

function categoryError(error: { code: string; message: string }): never {
  if (error.code === "23505") throw new ItemError("A category with that name already exists", 409);
  if (error.code === "42P01" || error.code === "PGRST205") {
    throw new ItemError("Catalogue categories need the latest database migration", 503);
  }
  throw new ItemError(`Could not load or save categories: ${error.message}`, 500);
}

export async function listCatalogueCategories(scope: CategoryScope): Promise<Category[]> {
  const categories: Category[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await getSupabaseAdmin().from(tables[scope])
      .select("id,name").order("name").order("id").range(offset, offset + 999);
    if (error) categoryError(error);
    categories.push(...data);
    if (data.length < 1000) return categories;
  }
}

export async function createCatalogueCategory(scope: CategoryScope, name: string): Promise<Category> {
  const { data, error } = await getSupabaseAdmin().from(tables[scope]).insert({ name }).select("id,name").single();
  if (error) categoryError(error);
  return data;
}
