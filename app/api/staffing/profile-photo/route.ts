import { operationsRpc, staffId } from "@/lib/staffing/operations-service";
import { StaffingError, staffingResponse } from "@/lib/staffing/service";

export const dynamic = "force-dynamic";
const maxBytes = 131072;

export async function GET(request: Request) {
  try {
    const p_staff = staffId(new URL(request.url).searchParams.get("staff"));
    const image = await operationsRpc<string | null>("staffing_read_profile_photo", { p_staff });
    if (!image) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(Buffer.from(image, "base64")), { headers: {
      "Content-Type": "image/jpeg", "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'",
    } });
  } catch (error) {
    return staffingResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if ((origin && origin !== new URL(request.url).origin)
        || request.headers.get("content-type") !== "image/jpeg") throw new StaffingError("Invalid photo request.", 403);
    const p_staff = staffId(new URL(request.url).searchParams.get("staff"));
    const reader = request.body?.getReader();
    if (!reader) throw new StaffingError("Choose a profile photo.", 400);
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > maxBytes) {
          await reader.cancel();
          throw new StaffingError("The profile photo is too large.", 413);
        }
        chunks.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    const jpeg = Buffer.concat(chunks);
    if (jpeg.length < 5 || !jpeg.subarray(0, 3).equals(Buffer.from([255,216,255]))
        || !jpeg.subarray(-2).equals(Buffer.from([255,217]))) throw new StaffingError("Choose a valid profile photo.", 400);
    await operationsRpc("staffing_set_profile_photo", { p_staff, p_jpeg: jpeg.toString("base64") });
    return new Response(null, { status: 204 });
  } catch (error) {
    return staffingResponse(error);
  }
}
