import type { AdjustmentDirection, AdjustmentReason } from "./adjustment-model";

export const OPERATION_PAGE_SIZE = 50;
export const operationKinds = { receiving: "Receiving", stock_opname: "Stock Opname", sale: "Sale", adjustment: "Adjustment" } as const;
export type OperationKind = keyof typeof operationKinds;
export type InventoryEntryKind = Exclude<OperationKind, "sale">;
export type OperationStatus = "recorded" | "count" | "preview" | "pending" | "posted";
export const operationStatuses: Record<OperationStatus, string> = {
  recorded: "Recorded",
  count: "Recorded",
  preview: "Deduction preview",
  pending: "Pending",
  posted: "Posted",
};

export type Operation = {
  storeId: string;
  storeName: string;
  locationCode: string | null;
  timeZone: string;
  kind: OperationKind;
  status: OperationStatus;
  sourceId: string;
  sourceReference: string;
  reference: string;
  effectiveAt: string;
  recordedAt: string | null;
  actor: string;
  entryReason?: AdjustmentReason | "reversal";
  entryDirection?: AdjustmentDirection;
};

export type OperationLine = { key: string; name: string; quantity: number | null; unit: string; context?: string };
export type OperationDetail = {
  operation: Operation;
  lines: OperationLine[];
  movements: OperationLine[];
  issues: string[];
  sale?: { postedAt?: string };
  receiving?: { supplier?: string; note?: string; shipping?: number; tax?: number; photos: ("receipt" | "goods")[] };
  adjustment?: {
    reason: AdjustmentReason | "reversal";
    note: string;
    planned?: OperationLine[];
    postedAt?: string;
    reverses?: { id: string; referenceNumber: number };
    reversedBy?: { id: string; referenceNumber: number };
  };
};
export type OperationBranch = { id: string; name: string; locationCode: string | null };
export type OperationPage = { rows: Operation[]; total: number; page: number };

export function isOperationKind(value: string): value is OperationKind {
  return Object.hasOwn(operationKinds, value);
}

export function operationDisplayReference(operation: Pick<Operation, "kind" | "reference" | "sourceReference">): string {
  if (operation.kind === "sale") return operation.sourceReference;
  const prefix = operation.kind === "stock_opname" ? "SO" : operation.kind === "adjustment" ? "A" : "R";
  return `${prefix}-${operation.reference.slice(operation.reference.lastIndexOf("-") + 1)}`;
}
