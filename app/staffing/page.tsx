import { redirect } from "next/navigation";

export default async function StaffingPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const { store } = await searchParams;
  redirect(store ? `/staffing/attendance?store=${encodeURIComponent(store)}` : "/staffing/attendance");
}
