import { beforeEach, describe, expect, it, vi } from "vitest";
const calls = vi.hoisted(() => ({ actor: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/staffing/service", async () => ({ ...await vi.importActual<typeof import("@/lib/staffing/service")>("@/lib/staffing/service"), staffingActor: calls.actor }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({ rpc: calls.rpc }) }));
import { GET, POST } from "@/app/api/staffing/schedule/settings/route";
import { StaffingError } from "@/lib/staffing/service";
const body = { store_id: "10000000-0000-0000-0000-000000000001", version: "v", roles: [{ name: "Cs" }], sessions: ["S1", "S2", "S3", "S4", "S5"].map(code => ({ code, starts_at: "08:00", ends_at: "16:00" })) };
const req = (value: unknown = body, origin = "http://local", type = "application/json") => new Request("http://local/api/staffing/schedule/settings", { method: "POST", headers: { "Content-Type": type, Origin: origin }, body: JSON.stringify(value) });
beforeEach(() => { vi.clearAllMocks(); calls.actor.mockResolvedValue({ p_actor: "scoped-manager", p_bootstrap: false }); calls.rpc.mockResolvedValue({ data: {}, error: null }); });
describe("schedule settings HTTP boundary", () => {
  it("reads central store settings with session-derived authorization", async () => {
    expect((await GET(new Request("http://local/api/staffing/schedule/settings?store="+body.store_id))).status).toBe(200);
    expect(calls.rpc).toHaveBeenCalledWith("staffing_store_schedule_settings", {p_actor:"scoped-manager",p_bootstrap:false,p_store:body.store_id});
    calls.rpc.mockResolvedValueOnce({error:{message:"FORBIDDEN"}});
    expect((await GET(new Request("http://local/api/staffing/schedule/settings?store="+body.store_id))).status).toBe(403);
    calls.rpc.mockClear();expect((await GET(new Request("http://local/api/staffing/schedule/settings?store=bad"))).status).toBe(400);expect(calls.rpc).not.toHaveBeenCalled();
  });
  it("derives the actor from the session and forwards only branch configuration fields", async () => {
    expect((await POST(req({ ...body, p_actor: null, p_bootstrap: true }))).status).toBe(200);
    expect(calls.rpc).toHaveBeenCalledWith("staffing_save_schedule_settings", { p_actor: "scoped-manager", p_bootstrap: false, p_store: body.store_id, p_version: "v", p_roles: body.roles, p_sessions: body.sessions });
  });
  it("validates role abbreviations and forwards a saved code or explicit clear", async () => {
    expect((await POST(req({ ...body, roles: [{ name: "Cashier", abbreviation: "has space" }] }))).status).toBe(400);
    expect(calls.rpc).not.toHaveBeenCalled();
    const roles = [{ name: "Cashier", abbreviation: "CS" }, { name: "Runner", abbreviation: null }];
    expect((await POST(req({ ...body, roles }))).status).toBe(200);
    expect(calls.rpc).toHaveBeenCalledWith("staffing_save_schedule_settings", expect.objectContaining({ p_roles: roles }));
  });
  it("requires authentication and respects database scope", async () => {
    calls.actor.mockRejectedValueOnce(new StaffingError("Authentication required", 401)); expect((await POST(req())).status).toBe(401); expect(calls.rpc).not.toHaveBeenCalled();
    calls.rpc.mockResolvedValueOnce({ error: { message: "FORBIDDEN" } }); expect((await POST(req())).status).toBe(403);
  });
  it("rejects cross-origin and non-JSON requests before touching the database", async () => {
    expect((await POST(req(body, "https://unrelated.example"))).status).toBe(403);
    expect((await POST(req(body, "http://local", "text/plain"))).status).toBe(403);
    expect(calls.actor).not.toHaveBeenCalled(); expect(calls.rpc).not.toHaveBeenCalled();
  });
  it("bounds the submitted catalogs and reports concurrent edits as conflicts", async () => {
    for (const data of [null, [], { ...body, store_id: "bad" }, { ...body, roles: Array(51).fill({ name: "Cs" }) }, { ...body, sessions: [] }]) expect((await POST(req(data))).status).toBe(400);
    expect(calls.rpc).not.toHaveBeenCalled(); calls.rpc.mockResolvedValueOnce({ error: { message: "SCHEDULE_STALE" } }); expect((await POST(req())).status).toBe(409);
  });  it("binds draft settings changes to the weekly schedule version", async () => {
    expect((await POST(req({ ...body, week_start: "2026-11-30", schedule_version: "schedule-version" }))).status).toBe(200);
    expect(calls.rpc).toHaveBeenCalledWith("staffing_save_schedule_settings_week", expect.objectContaining({ p_actor: "scoped-manager", p_week: "2026-11-30", p_schedule_version: "schedule-version" }));
    expect((await POST(req({ ...body, week_start: "2026-12-01", schedule_version: "schedule-version" }))).status).toBe(400);
  });

});
