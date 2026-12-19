import { adjustmentReasons, type AdjustmentDirection, type AdjustmentReason } from "@/lib/operations/adjustment-model";
import styles from "./inventory-adjustment.module.css";

export function AdjustmentReasonBadge({ reason, reversalDirection }: { reason: AdjustmentReason | "reversal"; reversalDirection?: AdjustmentDirection }) {
  const details = reason === "reversal" ? { label: "Reversal", direction: reversalDirection } : adjustmentReasons[reason];
  return <span className={styles.reasonBadge} data-direction={details.direction}>{details.label}</span>;
}
