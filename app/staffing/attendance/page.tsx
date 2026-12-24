import { AttendanceQueue } from "@/components/staffing/attendance-queue";
import { staffingDashboard } from "@/lib/staffing/service";

export const dynamic = "force-dynamic";

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const [{ stores }, { store }] = await Promise.all([staffingDashboard(), searchParams]);
  const current = stores.find(branch => branch.id === store) ?? stores.find(branch => branch.active) ?? stores[0];
  return <AttendanceQueue key={current?.id} stores={stores} initialStore={current?.id ?? ""} />;
}
