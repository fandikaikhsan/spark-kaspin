import { isBusinessDate } from "@/lib/analytics/dashboard";
import { requireSameOrigin, SessionAccessError } from "@/lib/auth/server-session";
import { isStoreId } from "@/lib/stores";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const itemStatuses = ["ongoing", "pending", "preparing", "cooking", "ready", "done", "cancelled"];

export class KdsError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export function kdsJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function kdsErrorResponse(error: unknown) {
  if (error instanceof SessionAccessError || error instanceof KdsError) {
    return kdsJson({ error: error.message }, error.status);
  }
  return kdsJson({ error: "Kitchen API temporarily unavailable" }, 503);
}

export function kdsStoreId(value: unknown) {
  if (!isStoreId(value)) throw new KdsError("store_id must be a store UUID");
  return value;
}

export function kdsBusinessDate(value: string | null) {
  if (value === null) return null;
  if (!isBusinessDate(value) || value.startsWith("0000")) {
    throw new KdsError("business_date must be a valid YYYY-MM-DD date");
  }
  return value;
}

export function kdsPagination(params: URLSearchParams) {
  return {
    p_limit: wholeNumber(params.get("limit") ?? "50", "limit", 1, 100),
    p_offset: wholeNumber(params.get("offset") ?? "0", "offset", 0),
  };
}

function wholeNumber(value: unknown, field: string, min: number, max = 2147483647) {
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < min || number > max) {
    throw new KdsError(`${field} must be an integer between ${min} and ${max}`);
  }
  return number;
}

export function kdsItemKey(storeId: unknown, transactionCode: unknown, lineNumber: unknown) {
  if (typeof transactionCode !== "string" || !transactionCode.trim()) {
    throw new KdsError("transaction_code is required");
  }
  return {
    p_store_id: kdsStoreId(storeId),
    p_transaction_code: transactionCode,
    p_line_number: wholeNumber(lineNumber, "line_number", 0),
  };
}

export async function readKdsStatusUpdate(request: Request) {
  requireSameOrigin(request);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    throw new KdsError("Content-Type must be application/json", 415);
  }
  const input = await request.json().catch(() => null);
  if (!input || !itemStatuses.includes(input.status) || !itemStatuses.includes(input.expected_status)) {
    throw new KdsError("status and expected_status must be valid kitchen statuses");
  }
  return {
    ...kdsItemKey(input.store_id, input.transaction_code, input.line_number),
    p_status: input.status as string,
    p_expected_status: input.expected_status as string,
  };
}

export async function kdsQuery(
  name: "kds_app_stores" | "kds_app_orders" | "kds_app_item_history" | "kds_app_set_item_status",
  params: Record<string, string | number | null>,
) {
  const { data, error } = await getSupabaseAdmin().rpc(name, params);
  if (!error) return data;
  if (error.code === "42501") throw new KdsError("Store access denied", 403);
  if (error.code === "P0002") throw new KdsError("Item not found", 404);
  if (error.code === "PT409") throw new KdsError("Item status changed. Reload the order and retry.", 409);
  throw error;
}
