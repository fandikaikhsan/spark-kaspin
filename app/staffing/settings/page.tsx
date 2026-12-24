import { redirect } from "next/navigation";
import { StaffingSettings } from "@/components/staffing/settings";
import { staffingDashboard } from "@/lib/staffing/service";
import { listStoreAdminSummaries } from "@/lib/store-admin";
import { listUsers } from "@/lib/users";
export const dynamic = "force-dynamic";
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ section?: string; staff?: string; store?: string }> }) {
  const [data, query] = await Promise.all([staffingDashboard(), searchParams]);
  if (!data.canConfigure) {
    if (query.section !== "schedule") redirect("/staffing/settings?" + new URLSearchParams({ section: "schedule", ...(query.store && { store: query.store }) }));
    return <StaffingSettings data={data} initialStores={[]} initialUsers={[]} section="schedule" storeId={query.store} bot={{ username: null, configured: false }} />;
  }
  const [stores, users] = await Promise.all([listStoreAdminSummaries(), listUsers()]);
  return <StaffingSettings data={data} initialStores={stores} initialUsers={users} section={query.section} staffId={query.staff} storeId={query.store}
    bot={{ username: process.env.STAFFING_TELEGRAM_BOT_USERNAME?.trim() || null, configured: !!process.env.STAFFING_TELEGRAM_BOT_TOKEN?.trim() }} />;
}
