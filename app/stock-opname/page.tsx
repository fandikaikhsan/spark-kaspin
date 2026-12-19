import { InventoryOperationsScreen } from "@/components/inventory-operations-screen";

export const dynamic = "force-dynamic";

export default function StockOpnamePage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return <InventoryOperationsScreen view="stock_opname" searchParams={searchParams} />;
}
