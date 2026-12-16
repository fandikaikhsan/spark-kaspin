import { cookies } from "next/headers";
import { currentSession } from "@/lib/auth/current-user";
import { SESSION_COOKIE, verifySessionToken, type UserRole } from "@/lib/auth/session";

export class SessionAccessError extends Error {
  constructor(public status: 401 | 403) {
    super(status === 401 ? "Authentication required" : "Access denied");
  }
}

export async function requireSessionRole(...roles: UserRole[]) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await currentSession(await verifySessionToken(token));
  if (!session) throw new SessionAccessError(401);
  if (!roles.includes(session.role)) throw new SessionAccessError(403);
  return session;
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new SessionAccessError(403);
}
