import Link from "next/link";
import { redirect } from "next/navigation";
import { CatalogueCategories } from "@/components/catalogue-categories";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { listCatalogueCategories } from "@/lib/catalogue-categories";
import { listCategories } from "@/lib/products/service";
import type { Category } from "@/lib/products/model";

export const dynamic = "force-dynamic";

export default async function CategoriesPage({searchParams}: {searchParams: Promise<{scope?: string; store?: string}>}) {
  const {scope: parameter, store} = await searchParams;
  const scope = parameter === "product" || parameter === "menu" ? parameter : "item";
  try { await requireItemManager(); }
  catch (error) {
    if (error instanceof ItemError && error.status === 401) redirect("/login?next=/categories");
    return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;
  }
  let categories: Category[] = [];
  let error = "";
  try { categories = await (scope === "menu" ? listCategories() : listCatalogueCategories(scope)); }
  catch (cause) { error = cause instanceof Error ? cause.message : "Could not load categories."; }
  return <CatalogueCategories key={scope} scope={scope} store={store} initialCategories={categories} initialError={error} />;
}
