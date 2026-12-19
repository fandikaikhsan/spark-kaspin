import Link from "next/link";
import { redirect } from "next/navigation";
import { ReceivingPage } from "@/components/receiving";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { listStores, type Store } from "@/lib/stores";
import { listReceivingItems } from "@/lib/receiving/service";
import type { ReceivingItem } from "@/lib/receiving/model";
export const dynamic = "force-dynamic";
export default async function ReceivingRoute({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const parameters = await searchParams;
  let session;
  try { session = await requireItemManager(); }
  catch (error) { if (error instanceof ItemError && error.status === 401) redirect("/login?next=/receiving/new"); return <main className="shell"><h1>Access required</h1><Link href="/">Back to dashboard</Link></main>; }
  let stores: Store[] = []; let items: ReceivingItem[] = []; let initialError: string | null = null;
  try {
    [stores, items] = await Promise.all([listStores(true), listReceivingItems()]);
    stores.sort((a,b) => Number(b.id === parameters.store) - Number(a.id === parameters.store));
  } catch (error) { initialError = error instanceof Error ? error.message : "Receiving gagal dimuat"; }
  return <ReceivingPage key={stores[0]?.id} stores={stores} items={items} initialReceivings={[]} initialError={initialError} managerName={session.username} />;
}
