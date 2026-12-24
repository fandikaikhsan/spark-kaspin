import { InventoryOperationsScreen } from "@/components/inventory-operations-screen";

export const dynamic = "force-dynamic";

export default function OperationsPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return <InventoryOperationsScreen view="operations" searchParams={searchParams} />;
}
