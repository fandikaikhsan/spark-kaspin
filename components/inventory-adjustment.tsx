"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ProductIngredientPicker } from "@/components/product-ingredient-picker";
import { DetailHeading } from "./detail-heading";
import { sendAdjustment } from "@/lib/operations/adjustment-client";
import {
  adjustmentReasons, adjustmentReference, MAX_ADJUSTMENT_LINES,
  type AdjustmentInput, type AdjustmentReason, type AdjustmentResult, type AdjustmentTarget, type ConfirmedAdjustment,
} from "@/lib/operations/adjustment-model";
import { newSubmissionId } from "@/lib/operations/submission-id";
import type { Store } from "@/lib/stores";
import styles from "./inventory-adjustment.module.css";
import table from "./items.module.css";

type DraftLine = { key: number; target: string; quantity: string; unitId: string };
const blankLine = (key: number): DraftLine => ({ key, target: "", quantity: "", unitId: "" });
const signedAmount = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 9, signDisplay: "exceptZero" });

function branchTime(store: Store, time: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: store.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(time);
  const { year, month, day, hour, minute } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

export function InventoryAdjustmentForm({ store, targets, openedAt }: {
  store: Store; targets: AdjustmentTarget[]; openedAt: string;
}) {
  const [occurredAt, setOccurredAt] = useState(() => branchTime(store, new Date(openedAt)));
  const [reason, setReason] = useState<AdjustmentReason | "">("");
  const [lines, setLines] = useState([blankLine(0)]);
  const [invalidLine, setInvalidLine] = useState<number | null>(null);
  const [reservation, setReservation] = useState<AdjustmentResult | null>(null);
  const [reservationError, setReservationError] = useState("");
  const [reservationAttempt, setReservationAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const nextLine = useRef(1);
  const submitting = useRef(false);
  const requestId = useRef<string | null>(null);
  const { id: storeId } = store;
  const back = `/adjustments?${new URLSearchParams({ store: storeId })}`;
  const direction = reason ? adjustmentReasons[reason].direction : undefined;
  const options = direction === "addition" ? targets.filter((target) => target.kind === "item") : targets;
  const targetLabel = direction === "addition" ? "Item" : "Item or Product";

  useEffect(() => {
    requestId.current ??= newSubmissionId();
    let ignore = false;
    sendAdjustment<AdjustmentResult>({ action: "reserve", id: requestId.current, storeId }).then((draft) => {
      if (!ignore) setReservation(draft);
    }).catch((cause) => {
      if (!ignore) setReservationError(cause instanceof Error ? cause.message : "Could not create the adjustment reference.");
    });
    return () => { ignore = true; };
  }, [reservationAttempt, storeId]);

  function updateLine(key: number, values: Partial<DraftLine>) {
    setLines((previous) => previous.map((line) => line.key === key ? { ...line, ...values } : line));
    if (invalidLine === key) setInvalidLine(null);
  }

  function changeReason(value: AdjustmentReason | "") {
    setReason(value);
    setInvalidLine(null);
    setError("");
    if (value && adjustmentReasons[value].direction === "addition") {
      const rawLines = lines.filter((line) => !line.target.startsWith("product:"));
      if (rawLines.length !== lines.length) {
        setLines(rawLines.length ? rawLines : [blankLine(nextLine.current++)]);
        setError("Product rows were removed. Stock additions use raw Items.");
      }
    }
  }

  async function confirmAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reservation || !reason || submitting.current) return;
    setError("");
    const output: AdjustmentInput["lines"] = [];
    for (const [index, line] of lines.entries()) {
      const selected = options.find((target) => target.id === line.target);
      if (!selected) {
        setInvalidLine(line.key);
        setError(`Choose a catalogue entry from the search results on line ${index + 1}.`);
        return;
      }
      output.push({ kind: selected.kind, targetId: selected.code, quantity: Number(line.quantity), unitId: line.unitId });
    }
    const adjustment = { id: reservation.id, storeId, occurredAt, reason, note: "", lines: output };
    submitting.current = true;
    setBusy(true);
    try {
      await sendAdjustment<ConfirmedAdjustment>({ action: "confirm", adjustment });
      router.replace(back);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm the adjustment.");
      submitting.current = false;
      setBusy(false);
    }
  }

  const parent = { label: "Adjustments", destination: { href: back } };
  return <main className={table.shell}>
    <form className={`${table.editor} ${styles.form}`} onSubmit={confirmAdjustment}>
      <DetailHeading section="Inventory" parents={[parent]} back={parent} disabled={busy} className={styles.referenceHeading}>
        <h1>{reservation ? adjustmentReference(reservation.referenceNumber) : "New Adjustment"}</h1>
      </DetailHeading>
      <fieldset className={styles.fields} disabled={busy}>
      <section className={table.panel}>
        <div className={styles.metadata}>
          <label>Reason<select required className={styles.reasonSelect} data-direction={direction} value={reason}
            onChange={(event) => changeReason(event.target.value as AdjustmentReason | "")}>
            <option value="" disabled>Select a reason</option>
            {(["addition", "subtraction"] as const).map((group) => <optgroup key={group} label={group === "addition" ? "Add stock" : "Subtract stock"}>
              {Object.entries(adjustmentReasons).filter(([, details]) => details.direction === group)
                .map(([value, details]) => <option key={value} value={value}>{details.label}</option>)}
            </optgroup>)}
          </select></label>
          <label>Scheduled<span className={styles.fieldDetails}>
            <input type="datetime-local" required value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} />
            <small>{store.name} · {store.utcOffset}</small>
          </span></label>
        </div>
      </section>
      <section className={table.panel}>
        <div className={`${styles.line} ${styles.head}`} aria-hidden="true"><span>{targetLabel}</span><span>Quantity</span><span>Unit</span><span>Stock Change</span></div>
        <ul className={styles.rows}>{lines.map((line, index) => {
          const target = options.find((entry) => entry.id === line.target);
          const unit = target?.units.find((entry) => entry.id === line.unitId);
          const quantity = Number(line.quantity);
          const change = target && unit && direction && quantity > 0 ? quantity * unit.conversion * (direction === "addition" ? 1 : -1) : null;
          return <li key={line.key} className={styles.line}>
            <ProductIngredientPicker label={`${targetLabel} ${index + 1}`} options={options} value={line.target} invalid={invalidLine === line.key}
              placeholder={direction === "addition" ? "Search Items…" : "Search Items or Products…"}
              onChange={(value) => updateLine(line.key, { target: value, unitId: options.find((entry) => entry.id === value)?.units[0]?.id ?? "" })} />
            <input type="number" inputMode="decimal" min="0.000000001" max="1000000000000" step="any" value={line.quantity}
              aria-label={`Quantity ${index + 1}`} placeholder="Quantity" required onChange={(event) => updateLine(line.key, { quantity: event.target.value })} />
            <select value={line.unitId} aria-label={`Unit ${index + 1}`} required disabled={!target}
              onChange={(event) => updateLine(line.key, { unitId: event.target.value })}>
              <option value="" disabled>Unit</option>{target?.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
            </select>
            <span className={styles.change} aria-label={`Stock change ${index + 1}`}>
              {change === null ? "—" : `${signedAmount.format(change)} ${target?.unit}`}
              {change !== null && target?.kind === "product" && <small>via recipe</small>}
            </span>
            <button type="button" className={styles.remove} aria-label={`Remove line ${index + 1}`} disabled={lines.length === 1}
              onClick={() => { setLines((previous) => previous.filter((entry) => entry.key !== line.key)); if (invalidLine === line.key) setInvalidLine(null); }}>×</button>
          </li>;
        })}</ul>
        <button type="button" className={styles.add} disabled={lines.length >= MAX_ADJUSTMENT_LINES}
          onClick={() => { const key = nextLine.current++; setLines((previous) => [...previous, blankLine(key)]); }}>+ Add line</button>
      </section>
      </fieldset>
      {!options.length && <p className={styles.feedback} role="status">No catalogue entries are available for this adjustment.</p>}
      {reservationError && <p className={`error ${styles.feedback}`} role="alert">{reservationError}</p>}
      {error && <p className={`error ${styles.feedback}`} role="alert">{error}</p>}
      <div className={styles.actions}>
        <Link className={table.secondary} href={back}>Cancel</Link>
        {reservationError && <button type="button" className={table.secondary} onClick={() => { setReservationError(""); setReservationAttempt((previous) => previous + 1); }}>Retry</button>}
        <button type="submit" className={table.primary} disabled={busy || !reservation || !options.length}>
          {busy ? "Saving…" : !reservation && !reservationError ? "Creating reference…" : "Confirm Adjustment"}
        </button>
      </div>
    </form>
  </main>;
}
