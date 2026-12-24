import Link from "next/link";
import { redirect } from "next/navigation";
import { InventoryAdjustmentForm } from "@/components/inventory-adjustment";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { listAdjustmentTargets } from "@/lib/operations/adjustment-service";
import { listStores } from "@/lib/stores";

export const dynamic = "force-dynamic";

export default async function NewAdjustmentPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const { store } = await searchParams;
  const next = store ? `/adjustments/new?${new URLSearchParams({ store })}` : "/adjustments/new";
  try {
    await requireItemManager();
  } catch (error) {
    if (error instanceof ItemError && error.status === 401) redirect(`/login?next=${encodeURIComponent(next)}`);
    if (!(error instanceof ItemError) || error.status !== 403) throw error;
    return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;
  }
  try {
    const [stores, targets] = await Promise.all([listStores(true), listAdjustmentTargets()]);
    const branch = store ? stores.find((entry) => entry.id === store) : stores[0];
    if (!branch) throw new ItemError("Choose an active branch from your account menu before creating an adjustment.");
    return <InventoryAdjustmentForm key={branch.id} store={branch} targets={targets} openedAt={new Date().toISOString()} />;
  } catch (error) {
    return <main className="shell"><h1>New Adjustment</h1>
      <p className="error">{error instanceof Error ? error.message : "Could not load the adjustment form."}</p>
      <Link href="/adjustments">Back to Adjustments</Link></main>;
  }
}
