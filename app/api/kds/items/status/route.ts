import { requireSessionRole } from "@/lib/auth/server-session";
import { kdsErrorResponse, kdsItemKey, kdsJson, kdsPagination, kdsQuery, readKdsStatusUpdate } from "@/lib/kds/api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await requireSessionRole("kitchen");
    const params = new URL(request.url).searchParams;
    const events = await kdsQuery("kds_app_item_history", {
      p_user_id: session.userId,
      ...kdsItemKey(params.get("store_id"), params.get("transaction_code"), params.get("line_number")),
      ...kdsPagination(params),
    });
    return kdsJson({ events });
  } catch (error) {
    return kdsErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireSessionRole("kitchen");
    return kdsJson(await kdsQuery("kds_app_set_item_status", {
      p_user_id: session.userId,
      ...await readKdsStatusUpdate(request),
    }));
  } catch (error) {
    return kdsErrorResponse(error);
  }
}
