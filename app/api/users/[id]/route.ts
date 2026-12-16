import { listUsers, parseUserInput, updateUser } from "@/lib/users";
import { requireSameOrigin, requireSessionRole, SessionAccessError } from "@/lib/auth/server-session";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    requireSameOrigin(request);
    await requireSessionRole("admin", "super_admin");
    const { id } = await context.params;
    await updateUser(id, parseUserInput(await request.json(), false));
    return Response.json({ users: await listUsers() });
  } catch (error) {
    if (error instanceof SessionAccessError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not update user" },
      { status: 400 },
    );
  }
}
