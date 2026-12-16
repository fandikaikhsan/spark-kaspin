import { createUser, listUsers, parseUserInput } from "@/lib/users";
import { requireSameOrigin, requireSessionRole, SessionAccessError } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireSessionRole("admin", "super_admin");
    return Response.json({ users: await listUsers() });
  } catch (error) {
    if (error instanceof SessionAccessError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not load users" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    await requireSessionRole("admin", "super_admin");
    await createUser(parseUserInput(await request.json(), true));
    return Response.json({ users: await listUsers() }, { status: 201 });
  } catch (error) {
    if (error instanceof SessionAccessError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not create user" },
      { status: 400 },
    );
  }
}
