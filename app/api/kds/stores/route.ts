import { requireSessionRole } from "@/lib/auth/server-session";
import { kdsErrorResponse, kdsJson, kdsQuery } from "@/lib/kds/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSessionRole("kitchen");
    const stores = await kdsQuery("kds_app_stores", { p_user_id: session.userId });
    return kdsJson({ stores });
  } catch (error) {
    return kdsErrorResponse(error);
  }
}
