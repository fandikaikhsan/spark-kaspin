import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { allowedPath } from "@/lib/auth/current-user";
import { createSessionToken, SESSION_COOKIE, type UserRole } from "@/lib/auth/session";
import { parseUserInput } from "@/lib/users";
import { POST as login } from "@/app/api/auth/login/route";
import { GET as listStores } from "@/app/api/kds/stores/route";
import { GET as listOrders } from "@/app/api/kds/orders/route";
import { PATCH as updateStatus } from "@/app/api/kds/items/status/route";
import { POST as addUser } from "@/app/api/users/route";

const mocks = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  lookup: vi.fn(),
  rpc: vi.fn(),
  findStores: vi.fn(),
  insert: vi.fn(),
  listAccounts: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: mocks.cookie }) }) }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => table === "stores"
      ? { select: () => ({ eq: () => ({ in: mocks.findStores }) }) }
      : { select: () => ({ eq: () => ({ maybeSingle: mocks.lookup }), order: mocks.listAccounts }), insert: mocks.insert },
    rpc: mocks.rpc,
  }),
}));

const userId = "20000000-0000-0000-0000-000000000001";
const storeId = "10000000-0000-0000-0000-000000000001";
const orderUrl = `https://spark.example/api/kds/orders?store_id=${storeId}`;
const update = { store_id: storeId, transaction_code: "receipt-1", line_number: 0, expected_status: "pending", status: "ready" };

async function signIn(role: UserRole, active = true) {
  mocks.cookie = await createSessionToken({ userId, username: "sarkopkitchen", role });
  mocks.lookup.mockResolvedValue({ data: { role, active }, error: null });
}

function patch(body: object, origin = "https://spark.example") {
  return new Request("https://spark.example/api/kds/items/status", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("AUTH_SESSION_SECRET", "kds-test-session-secret");
  vi.resetAllMocks();
  mocks.cookie = undefined;
});
afterEach(() => vi.unstubAllEnvs());

describe("kitchen session and API boundaries", () => {
  it("lets a currently active kitchen account use only the designated protected paths", async () => {
    expect(allowedPath("kitchen", "/api/kds/stores")).toBe(true);
    for (const path of ["/", "/staffing", "/api/stores", "/api/users", "/api/kds/internal"]) {
      expect(allowedPath("kitchen", path)).toBe(false);
    }
    expect((await listStores()).status).toBe(401);
    await signIn("manager");
    expect((await listStores()).status).toBe(403);
    await signIn("kitchen", false);
    expect((await listStores()).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    await signIn("kitchen");
    mocks.rpc.mockResolvedValue({ data: [{ id: storeId }], error: null });
    expect(await (await listStores()).json()).toEqual({ stores: [{ id: storeId }] });
    expect((await addUser(new Request("https://spark.example/api/users", { method: "POST" }))).status).toBe(403);
  });

  it("validates the order query and reports denied scope from the database", async () => {
    await signIn("kitchen");
    expect((await listOrders(new Request(`${orderUrl}&business_date=2026-02-29`))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    expect((await listOrders(new Request(orderUrl))).status).toBe(403);
    expect(mocks.rpc).toHaveBeenCalledWith("kds_app_orders", {
      p_user_id: userId, p_store_id: storeId, p_business_date: null, p_limit: 50, p_offset: 0,
    });
  });

  it("rejects cross-origin and invalid status writes and uses the actor from the session", async () => {
    await signIn("kitchen");
    expect((await updateStatus(patch(update, "https://different.example"))).status).toBe(403);
    expect((await updateStatus(patch({ ...update, status: "invalid" }))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PT409" } });
    expect((await updateStatus(patch({ ...update, user_id: "ignored" }))).status).toBe(409);
    expect(mocks.rpc).toHaveBeenCalledWith("kds_app_set_item_status", {
      p_user_id: userId, p_store_id: storeId, p_transaction_code: "receipt-1", p_line_number: 0,
      p_expected_status: "pending", p_status: "ready",
    });
  });

  it("accepts explicit store assignments only for kitchen accounts", () => {
    const account = { username: "sarkopkitchen", password: "test-password", storeIds: [storeId, storeId] };
    expect(parseUserInput({ ...account, role: "kitchen" }, true).storeIds).toEqual([storeId]);
    expect(() => parseUserInput({ ...account, role: "manager" }, true)).toThrow("require the kitchen role");
    expect(() => parseUserInput({ ...account, role: "kitchen", storeIds: ["invalid"] }, true)).toThrow("store UUIDs");
    expect(() => parseUserInput({ username: "sarkopkitchen", active: false }, false)).toThrow("only available roles");
  });

  it("provisions a scoped user through the admin API and signs in with the Spark login", async () => {
    await signIn("admin");
    const account = { username: "sarkopkitchen", password: "test-password", role: "kitchen", storeIds: [storeId] };
    mocks.findStores.mockResolvedValue({ data: [{ id: storeId }], error: null });
    mocks.insert.mockResolvedValue({ error: null });
    mocks.listAccounts.mockResolvedValue({ data: [], error: null });
    const created = await addUser(new Request("https://spark.example/api/users", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(account),
    }));
    expect(created.status).toBe(201);
    const stored = mocks.insert.mock.calls[0][0];
    expect(stored).toMatchObject({ role: "kitchen", kitchen_store_ids: [storeId] });
    expect(stored.password_hash).not.toBe(account.password);

    mocks.lookup.mockResolvedValue({ data: { ...stored, id: userId }, error: null });
    const signedIn = await login(new NextRequest("https://spark.example/api/auth/login", {
      method: "POST", body: JSON.stringify({ username: account.username, password: account.password }),
    }));
    expect(signedIn.status).toBe(200);
    expect(await signedIn.json()).toEqual({ username: account.username, role: "kitchen" });
    const sessionCookie = signedIn.headers.get("set-cookie");
    expect(sessionCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
    expect(sessionCookie).toContain("HttpOnly");
    mocks.cookie = sessionCookie?.split(";", 1)[0].slice(SESSION_COOKIE.length + 1);
    mocks.rpc.mockResolvedValue({ data: [{ id: storeId }], error: null });
    expect(await (await listStores()).json()).toEqual({ stores: [{ id: storeId }] });
  });
});
