import Link from "next/link";
import { redirect } from "next/navigation";
import { KasirpintarImport } from "@/components/kasirpintar-import";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";

export default async function ImportTransactionsPage() {
  try { await requireItemManager(); }
  catch (error) {
    if (error instanceof ItemError && error.status === 401) redirect("/login?next=/transactions/import");
    return <main className="shell"><h1>Manager access required</h1><Link href="/transactions">Transactions</Link></main>;
  }
  return <KasirpintarImport />;
}
