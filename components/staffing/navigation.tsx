import type { ComponentProps } from "react";
import { DashboardMenuHeader } from "@/components/dashboard-page-heading";

export function StaffingHeader(props: Omit<ComponentProps<typeof DashboardMenuHeader>, "section">) {
  return <DashboardMenuHeader {...props} section="Staffing" />;
}
