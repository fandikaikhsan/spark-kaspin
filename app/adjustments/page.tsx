import { InventoryOperationsScreen } from "@/components/inventory-operations-screen";

export const dynamic = "force-dynamic";

export default function AdjustmentsPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return <InventoryOperationsScreen view="adjustment" searchParams={searchParams} />;
}
