import { InventoryOperationsScreen } from "@/components/inventory-operations-screen";

export const dynamic = "force-dynamic";

export default function ReceivingPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return <InventoryOperationsScreen view="receiving" searchParams={searchParams} />;
}
