import { cookies } from "next/headers";
import { currentSession } from "@/lib/auth/current-user";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { readPosTelegramSettings, savePosTelegramSettings } from "@/lib/pos/telegram-settings";

export const dynamic = "force-dynamic";

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function authorizationError() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await currentSession(await verifySessionToken(token));
  if (!session) return json({ error: "Silakan masuk kembali." }, 401);
  if (session.role !== "admin" && session.role !== "super_admin") {
    return json({ error: "Hanya admin yang dapat mengatur akses bot POS." }, 403);
  }
  return null;
}

export async function GET() {
  try {
    const denied = await authorizationError();
    if (denied) return denied;

    const { data, error } = await readPosTelegramSettings();
    if (error) throw error;
    return json(data ?? { allowed_user_ids: [], revision: null });
  } catch {
    return json({ error: "Pengaturan bot POS belum dapat dimuat." }, 503);
  }
}

export async function PUT(request: Request) {
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) ||
    request.headers.get("content-type")?.split(";", 1)[0].trim() !== "application/json") {
    return json({ error: "Permintaan tidak valid." }, 403);
  }

  try {
    const denied = await authorizationError();
    if (denied) return denied;

    const input = await request.json().catch(() => null);
    const revision = input?.revision;
    if (typeof input?.userIds !== "string" ||
      (revision !== null && (typeof revision !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(revision)))) {
      return json({ error: "Daftar ID Telegram tidak valid." }, 400);
    }
    const ids: string[] = input.userIds.split(/[\s,]+/).filter(Boolean);
    if (ids.some(id => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
      return json({ error: "Gunakan ID akun Telegram berupa angka positif." }, 400);
    }

    const { data, error } = await savePosTelegramSettings(Array.from(new Set(ids), Number), revision);
    if (error && error.code !== "23505") throw error;
    if (!data) return json({ error: "Daftar akses telah berubah. Muat ulang sebelum menyimpan." }, 409);
    return json(data);
  } catch {
    return json({ error: "Daftar akses bot POS belum dapat disimpan." }, 503);
  }
}
