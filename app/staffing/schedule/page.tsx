import { ScheduleGrid } from "@/components/staffing/schedule-grid";
import { localTime } from "@/lib/staffing/model";
import { validDate } from "@/lib/staffing/operations-model";
import { staffingDashboard } from "@/lib/staffing/service";
import { listStores } from "@/lib/stores";

export const dynamic = "force-dynamic";

export default async function Scheduling({ searchParams }: { searchParams: Promise<{ store?: string; date?: string; week?: string }> }) {
  const [{ stores }, params] = await Promise.all([staffingDashboard(), searchParams]);
  const eligible = stores.filter(store => store.active);
  let current = eligible.find(store => store.id === params.store);
  if (!current && eligible.length > 1) {
    const dashboardDefault = (await listStores(true)).find(store => eligible.some(branch => branch.id === store.id));
    current = eligible.find(store => store.id === dashboardDefault?.id);
  }
  current ??= eligible[0];
  const askedDate = params.date || params.week;
  const date = validDate(askedDate) ? askedDate : localTime(new Date().toISOString(), current?.time_zone || "Asia/Jakarta").slice(0, 10);
  return <ScheduleGrid key={current?.id} branch={current} initialDate={date} />;
}
