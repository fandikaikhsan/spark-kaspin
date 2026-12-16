import { requireSessionRole } from "@/lib/auth/server-session";
import { kdsBusinessDate, kdsErrorResponse, kdsJson, kdsPagination, kdsQuery, kdsStoreId } from "@/lib/kds/api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await requireSessionRole("kitchen");
    const params = new URL(request.url).searchParams;
    return kdsJson(await kdsQuery("kds_app_orders", {
      p_user_id: session.userId,
      p_store_id: kdsStoreId(params.get("store_id")),
      p_business_date: kdsBusinessDate(params.get("business_date")),
      ...kdsPagination(params),
    }));
  } catch (error) {
    return kdsErrorResponse(error);
  }
}
