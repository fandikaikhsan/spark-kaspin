import { generateGridSchedule, type ScheduleGenerationInput } from "@/lib/staffing/schedule-grid-generation";

self.onmessage = (event: MessageEvent<ScheduleGenerationInput>) => {
  try {
    self.postMessage({ draft: generateGridSchedule(event.data) });
  } catch {
    self.postMessage({ error: "Draft schedule could not be generated." });
  }
};
