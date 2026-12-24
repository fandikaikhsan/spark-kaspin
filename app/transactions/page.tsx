import { businessClock } from "@/lib/analytics/dashboard";
import { TransactionsTable } from "@/components/transactions-table";
import { demoTransactionPage } from "@/lib/analytics/demo";
import { hasSupabaseConfig } from "@/lib/env";
import { listStores } from "@/lib/stores";
import { getTransactionsPage } from "@/lib/transactions";
import { transactionFilters } from "@/lib/transactions-model";

export const dynamic = "force-dynamic";

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") parameters.set(key, value);
  }
  if (!hasSupabaseConfig()) {
    const filters = transactionFilters(parameters, basis => businessClock("Asia/Jakarta", new Date(), basis).date);
    return <TransactionsTable initialData={demoTransactionPage(filters)} />;
  }

  const stores = await listStores(true);
  if (!stores.length) throw new Error("No active stores are configured. Open /settings to add one.");
  const store = stores.find(candidate => candidate.id === parameters.get("store")) || stores[0];
  const filters = transactionFilters(parameters, basis => businessClock(store.timeZone, new Date(), basis).date);
  const data = await getTransactionsPage(store, stores, filters);
  return <TransactionsTable key={`${data.store.id}-${data.filters.date}`} initialData={data} />;
}
