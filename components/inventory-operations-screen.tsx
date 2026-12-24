import Link from "next/link";
import { redirect } from "next/navigation";
import { InventoryOperations } from "@/components/inventory-operations";
import { requireItemManager } from "@/lib/items/auth";
import { ItemError } from "@/lib/items/model";
import { listOperationBranches } from "@/lib/operations/inventory-service";
import type { OperationBranch } from "@/lib/operations/inventory-model";

const screens = {
  operations: { path: "/operations", title: "Operations" },
  adjustment: { path: "/adjustments", title: "Adjustments" },
  receiving: { path: "/receiving", title: "Receiving" },
  stock_opname: { path: "/stock-opname", title: "Stock Opname" },
} as const;

export async function InventoryOperationsScreen({ view, searchParams }: {
  view: keyof typeof screens; searchParams: Promise<{ store?: string }>;
}) {
  const { path, title } = screens[view];
  try { await requireItemManager(); }
  catch (error) {
    if (error instanceof ItemError && error.status === 401) redirect(`/login?next=${path}`);
    return <main className="shell"><h1>Manager access required</h1><Link href="/">Back to dashboard</Link></main>;
  }
  let branches: OperationBranch[] = [];
  let branchError: string | null = null;
  try { branches = await listOperationBranches(); }
  catch (cause) { branchError = cause instanceof Error ? cause.message : "Could not load branches."; }
  const { store } = await searchParams;
  const initialStore = branches.find((branch) => branch.id === store)?.id ?? "";
  return <InventoryOperations key={`${view}/${initialStore}`} {...{ branches, initialStore, branchError, title, path }}
    fixedKind={view === "operations" ? undefined : view} />;
}
