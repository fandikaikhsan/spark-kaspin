import Link from "next/link";
import { redirect } from "next/navigation";
import { StockOpnamePage } from "@/components/stock-opname";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { listStores, type Store } from "@/lib/stores";
import { listStockForms } from "@/lib/stock-opname/form-service";
import type { StockForm } from "@/lib/stock-opname/forms";

export const dynamic = "force-dynamic";

export default async function NewStockOpname({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  let session;
  try { session = await requireItemManager(); }
  catch (error) {
    if (error instanceof ItemError && error.status === 401) redirect("/login?next=/stock-opname/new");
    return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;
  }
  const { store } = await searchParams;
  let stores: Store[] = [], forms: StockForm[] = [], error: string | null = null;
  try {
    [stores, forms] = await Promise.all([listStores(true), listStockForms(true)]);
    stores.sort((a, b) => Number(b.id === store) - Number(a.id === store));
  } catch { error = "Formulir belum tersedia. Muat ulang halaman."; }
  return <StockOpnamePage key={stores[0]?.id} stores={stores} initialForms={forms} initialError={error} managerName={session.username} />;
}
