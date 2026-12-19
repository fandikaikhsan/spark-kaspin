import { loadCatalog } from "@/lib/catalogue-products/service";
import { ItemError, parseItemId, type ItemUnit } from "@/lib/items/model";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import {
  adjustmentReasons, MAX_ADJUSTMENT_LINES, MAX_ADJUSTMENT_NOTE,
  type AdjustmentInput, type AdjustmentReason, type AdjustmentResult, type ConfirmedAdjustment,
  type AdjustmentTarget, type AdjustmentTargetKind,
} from "./adjustment-model";

type Actor = { userId: string; username: string };

function record(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ItemError("Enter the adjustment details.");
  return raw as Record<string, unknown>;
}

function uuid(value: unknown, message: string) {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new ItemError(message);
  }
  return value.toLowerCase();
}

function noteValue(value: unknown) {
  if (typeof value !== "string" || value.trim().length > MAX_ADJUSTMENT_NOTE) {
    throw new ItemError(`Enter a note of up to ${MAX_ADJUSTMENT_NOTE} characters.`);
  }
  return value.trim();
}

function adjustmentInput(raw: unknown): AdjustmentInput {
  const input = record(raw);
  const { occurredAt, reason } = input;
  if (typeof occurredAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(occurredAt)) {
    throw new ItemError("Enter the scheduled date and time.");
  }
  const date = new Date(`${occurredAt}:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== occurredAt || occurredAt.startsWith("0000")) {
    throw new ItemError("Enter a valid date and time.");
  }
  if (typeof reason !== "string" || !Object.hasOwn(adjustmentReasons, reason)) throw new ItemError("Select an adjustment reason.");
  const adjustmentReason = reason as AdjustmentReason;
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > MAX_ADJUSTMENT_LINES) {
    throw new ItemError(`Add 1 to ${MAX_ADJUSTMENT_LINES} adjustment lines.`);
  }
  return {
    id: uuid(input.id, "Adjustment ID is invalid."),
    storeId: uuid(input.storeId, "An active branch is required."),
    occurredAt,
    reason: adjustmentReason,
    note: noteValue(input.note),
    lines: input.lines.map((rawLine, index) => {
      const { kind, targetId, quantity, unitId } = record(rawLine);
      if (kind !== "item" && kind !== "product") throw new ItemError(`Select an Item or Product on line ${index + 1}.`);
      if (kind === "product" && adjustmentReasons[adjustmentReason].direction === "addition") {
        throw new ItemError(`Select a raw Item on line ${index + 1}. Products can only be used for subtractions.`);
      }
      if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 1e-9 || quantity > 1e12) {
        throw new ItemError(`Enter a valid positive quantity on line ${index + 1}.`);
      }
      return { kind, targetId: parseItemId(targetId), quantity, unitId: uuid(unitId, `Pick a unit on line ${index + 1}.`) };
    }),
  };
}

function checkAdjustment(error: { code: string; message: string } | null) {
  if (!error) return;
  if (["42P01", "42703", "42883", "PGRST202", "PGRST205"].includes(error.code)) {
    throw new ItemError("Inventory Adjustments needs its database migration.", 503);
  }
  if (error.code === "40001" || error.code === "23505") throw new ItemError(error.message, 409);
  if (error.code === "40P01") throw new ItemError("The catalogue is being updated. Try confirming again.", 409);
  if (error.code === "23514") throw new ItemError(error.message);
  throw new ItemError("Could not process the inventory adjustment.", 500);
}

export async function listAdjustmentTargets(): Promise<AdjustmentTarget[]> {
  const catalog = await loadCatalog();
  function target(kind: AdjustmentTargetKind, row: { id: string; name: string; baseUom: string; units?: ItemUnit[] }): AdjustmentTarget {
    const units = (row.units ?? []).flatMap((unit) => unit.isActive && unit.id ? [{ id: unit.id, name: unit.name, conversion: unit.conversion }] : []);
    return { kind, id: `${kind}:${row.id}`, name: row.name, code: row.id, typeLabel: kind === "item" ? "Item" : "Product", unit: row.baseUom, units };
  }
  return [
    ...catalog.items.filter((item) => item.isActive !== false).map((item) => target("item", item)),
    ...catalog.products.filter((product) => product.isActive && product.ingredients.length > 0).map((product) => target("product", product)),
  ].filter((entry) => entry.units.length > 0).sort((a, b) => a.name.localeCompare(b.name));
}

export async function handleAdjustmentAction(raw: unknown, actor: Actor): Promise<AdjustmentResult | ConfirmedAdjustment> {
  const body = record(raw);
  const db = getSupabaseAdmin();
  if (body.action === "reserve") {
    const { data, error } = await db.rpc("reserve_inventory_adjustment", {
      p_id: uuid(body.id, "Adjustment ID is invalid."),
      p_store: uuid(body.storeId, "An active branch is required."),
      p_actor_id: actor.userId,
    });
    checkAdjustment(error);
    return data as AdjustmentResult;
  }
  if (body.action === "reverse") {
    const note = noteValue(body.note);
    if (!note) throw new ItemError("Enter a reason for the reversal.");
    const { data, error } = await db.rpc("reverse_inventory_adjustment", {
      p_id: uuid(body.id, "Adjustment ID is invalid."),
      p_original: uuid(body.original, "Choose a posted adjustment."),
      p_note: note, p_actor_id: actor.userId, p_actor: actor.username,
    });
    checkAdjustment(error);
    return data as AdjustmentResult;
  }
  if (body.action !== "confirm") throw new ItemError("Choose an adjustment action.");
  const { data, error } = await db.rpc("confirm_inventory_adjustment", {
    p_input: adjustmentInput(body.adjustment), p_actor_id: actor.userId, p_actor: actor.username,
  });
  checkAdjustment(error);
  return data as ConfirmedAdjustment;
}
