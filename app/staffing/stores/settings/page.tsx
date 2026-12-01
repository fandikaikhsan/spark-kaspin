import { redirect } from "next/navigation";
export const dynamic = "force-dynamic";
export default async function StoreSettingsPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const query = await searchParams;
  redirect(`/staffing/settings?section=schedule${query.store ? `&store=${encodeURIComponent(query.store)}` : ""}`);
}
