import Link from "next/link";
import { redirect } from "next/navigation";
import { Products } from "@/components/products";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { loadCatalog } from "@/lib/catalogue-products/service";
import type { Catalog } from "@/lib/catalogue-products/model";
export const dynamic = "force-dynamic";
export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ create?: string; edit?: string; saved?: string }> }) {
  try { await requireItemManager(); }
  catch (error) { if (error instanceof ItemError && error.status === 401) redirect("/login?next=/products"); return <main className="shell"><h1>Manager access required</h1><p>Only managers and owners can access Products.</p><Link href="/">Back to dashboard</Link></main>; }
  let catalog: Catalog = { products: [], items: [] }; let initialError: string | null = null;
  try { catalog = await loadCatalog(); } catch (error) { initialError = error instanceof Error ? error.message : "Could not load products"; }
  const params=await searchParams;
  const message=params.saved==="recipe"?"Recipe saved.":params.saved==="product"?"Product saved.":null;
  return <Products key={params.edit??""} initialCatalog={catalog} initialError={initialError} initialMessage={message} startCreating={params.create === "1"} initialProductId={params.edit} />;
}
