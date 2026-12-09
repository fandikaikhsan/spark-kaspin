import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "@/app/api/pos/telegram-settings/route";

const calls = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn(), write: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/current-user", () => ({ currentSession: calls.session }));
vi.mock("@/lib/pos/telegram-settings", () => ({ readPosTelegramSettings: calls.read, savePosTelegramSettings: calls.write }));

const revision = "00000000-0000-4000-8000-000000000001";
const url = "https://dashboard.example/api/pos/telegram-settings";

function request(body: object, origin = "https://dashboard.example") {
  return new Request(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  calls.session.mockResolvedValue({ role: "admin" });
  calls.read.mockResolvedValue({ data: null, error: null });
  calls.write.mockResolvedValue({ data: { revision }, error: null });
});

describe("POS Telegram settings API", () => {
  it("requires an active dashboard admin for reading and editing", async () => {
    calls.session.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: "manager" });
    expect((await GET()).status).toBe(401);
    expect((await PUT(request({ userIds: "123", revision: null }))).status).toBe(403);
    expect(calls.read).not.toHaveBeenCalled();
    expect(calls.write).not.toHaveBeenCalled();
    expect(await (await GET()).json()).toEqual({ allowed_user_ids: [], revision: null });
  });

  it("stores distinct positive Telegram IDs and supports an explicitly empty list", async () => {
    expect((await PUT(request({ userIds: "8123456789, 23\n8123456789", revision: null }))).status).toBe(200);
    expect(calls.write).toHaveBeenLastCalledWith([8123456789, 23], null);
    expect((await PUT(request({ userIds: "", revision }))).status).toBe(200);
    expect(calls.write).toHaveBeenLastCalledWith([], revision);
  });

  it("rejects group IDs, unsafe integers, and cross-origin changes", async () => {
    for (const userIds of ["-100123456", "@username", "9007199254740992", "1e8"]) {
      expect((await PUT(request({ userIds, revision: null }))).status).toBe(400);
    }
    expect((await PUT(request({ userIds: "123", revision: null }, "https://other.example"))).status).toBe(403);
    expect(calls.write).not.toHaveBeenCalled();
  });

  it("reports concurrent updates instead of overwriting newer dashboard settings", async () => {
    calls.write.mockResolvedValueOnce({ data: null, error: { code: "23505" } });
    expect((await PUT(request({ userIds: "123", revision: null }))).status).toBe(409);
    calls.write.mockResolvedValueOnce({ data: null, error: null });
    expect((await PUT(request({ userIds: "123", revision }))).status).toBe(409);
  });
});
