import Link from "next/link";
import { redirect } from "next/navigation";
import { Items } from "@/components/items";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError, type Item } from "@/lib/items/model";
import { listItems } from "@/lib/items/service";
import { listCatalogueCategories } from "@/lib/catalogue-categories";
import type { Category } from "@/lib/products/model";

export const dynamic = "force-dynamic";

export default async function ItemsPage({ searchParams }: { searchParams: Promise<{ create?: string }> }) {
  try { await requireItemManager(); }
  catch (error) {
    if (error instanceof ItemError && error.status === 401) redirect("/login?next=/items");
    return <main className="shell"><h1>Manager access required</h1><p>Only managers and owners can access Items.</p><Link href="/">Back to dashboard</Link></main>;
  }
  let initialItems: Item[] = [];
  let initialCategories: Category[] = [];
  let initialError: string | null = null;
  try { [initialItems, initialCategories] = await Promise.all([listItems(), listCatalogueCategories("item")]); }
  catch (error) { initialError = error instanceof Error ? error.message : "Could not load items"; }
  const startCreating = (await searchParams).create === "1";
  return <Items initialItems={initialItems} initialCategories={initialCategories} initialError={initialError} startCreating={startCreating} />;
}
