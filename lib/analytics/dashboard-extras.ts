export type ShiftPerson = { id: string; name: string; roles: string[]; onDuty: boolean };
export type DashboardShift = { id: string; label: string; startsAt: string; endsAt: string; people: ShiftPerson[] };

export const onlinePlatforms = {
  grabfood: { label: "GrabFood", color: "#28684d" },
  gofood: { label: "GoFood", color: "#a22c37" },
} as const;
export type OnlinePlatform = keyof typeof onlinePlatforms;
export function isOnlinePlatform(value: unknown): value is OnlinePlatform {
  return value === "grabfood" || value === "gofood";
}

export type OnlineSales = {
  sales: number;
  orders: number;
  values: (number | null)[];
  labels: string[];
  comparison: number | null;
  comparisonLabel: string;
  incomplete: boolean;
  breakdown: { platform: OnlinePlatform; sales: number; values: (number | null)[] }[];
  uncovered: OnlinePlatform[];
  legacyGrab: boolean;
};

export type PlatformPreview = {
  branch: string;
  storeName: string;
  rows: number;
  skipped: number;
  orders: number;
  sales: number;
  dates: string[];
  observedDates: string[];
  grossSales: number;
  inserted?: number;
  updated?: number;
};

export function defaultShift(shifts: DashboardShift[], now: number) {
  return shifts.findLast((shift) => Date.parse(shift.startsAt) <= now && Date.parse(shift.endsAt) > now)
    ?? shifts.find((shift) => Date.parse(shift.startsAt) > now)
    ?? shifts.at(-1);
}

export function isOnDuty(session: {
  check_in_at: string; check_out_at: string | null; corrected_in_at: string | null; corrected_out_at: string | null; verification_state: string;
} | null, now: number) {
  return !!session && session.verification_state !== "rejected"
    && Date.parse(session.corrected_in_at ?? session.check_in_at) <= now
    && !(session.corrected_out_at ?? session.check_out_at);
}
