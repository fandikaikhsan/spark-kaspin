export const adjustmentReasons = {
  return_to_stock: { label: "Return to Stock", direction: "addition" },
  documented_addition: { label: "Other Documented Addition", direction: "addition" },
  waste: { label: "Waste", direction: "subtraction" },
  spoilage: { label: "Spoilage", direction: "subtraction" },
  expired: { label: "Expired Stock", direction: "subtraction" },
} as const;
export type AdjustmentReason = keyof typeof adjustmentReasons;
export type AdjustmentDirection = "addition" | "subtraction";
export type AdjustmentTargetKind = "item" | "product";
export const MAX_ADJUSTMENT_LINES = 100;
export const MAX_ADJUSTMENT_NOTE = 1000;

export type AdjustmentUnit = { id: string; name: string; conversion: number };
export type AdjustmentTarget = {
  id: string;
  name: string;
  typeLabel: string;
  code: string;
  unit: string;
  kind: AdjustmentTargetKind;
  units: AdjustmentUnit[];
};
export type AdjustmentLine = { kind: AdjustmentTargetKind; targetId: string; quantity: number; unitId: string };
export type AdjustmentEntry = { kind: AdjustmentTargetKind; targetId: string; name: string; unit: string; quantity: number };
export type AdjustmentInput = {
  id: string;
  storeId: string;
  occurredAt: string;
  reason: AdjustmentReason;
  note: string;
  lines: AdjustmentLine[];
};
export type PlannedAdjustmentMovement = { itemId: string; name: string; unit: string; quantityDelta: number };
export type AdjustmentResult = { id: string; referenceNumber: number };
export type ConfirmedAdjustment = AdjustmentResult & { status: "pending" | "posted" };

export function adjustmentReference(number: number): string {
  return `A-${String(number).padStart(6, "0")}`;
}
