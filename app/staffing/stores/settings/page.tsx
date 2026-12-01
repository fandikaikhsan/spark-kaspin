import { StoreScheduleSettings } from "@/components/staffing/store-schedule-settings";
import { staffingDashboard } from "@/lib/staffing/service";
export const dynamic = "force-dynamic";
export default async function StoreSettingsPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const [data, query] = await Promise.all([staffingDashboard(), searchParams]);
  return <StoreScheduleSettings stores={data.stores.filter(s => s.active && s.region_id)} canConfigure={data.canConfigure} initialStore={query.store} />;
}
