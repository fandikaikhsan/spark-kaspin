import type { ReviewedSession } from "./operations-model";
import type { ScheduleSession } from "./schedule";

export const attendancePageSize = 50;

export type AttendanceQueueRow = ReviewedSession & {
  staff_code: string;
  work_date: string;
  session_code?: string | null;
  role_names?: string[];
  can_quick_approve?: boolean;
};

export type AttendanceQueuePage = {
  rows: AttendanceQueueRow[];
  sessions: ScheduleSession[];
  pendingCount: number;
  total: number;
  page: number;
};
