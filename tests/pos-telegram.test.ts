import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handler } from "../aws/lambda/telegram";
import { handler as worker } from "../aws/lambda/worker";

const calls = vi.hoisted(() => ({ settings: vi.fn(), stores: vi.fn(), sync: vi.fn(), send: vi.fn(), staffing: vi.fn(), scheduledSync: vi.fn() }));
vi.mock("@/lib/pos/telegram-settings", () => ({ readPosTelegramSettings: calls.settings }));
vi.mock("@/lib/stores", () => ({ listStores: calls.stores, businessDateForTimeZone: () => "2026-12-09" }));
vi.mock("@/lib/sync", () => ({ syncPosDate: calls.sync, syncStoreData: calls.scheduledSync }));
vi.mock("@/lib/staffing/notifications", () => ({ flushStaffingNotifications: calls.staffing }));

const firstUser = 8_123_456_789;
const secondUser = 8_123_456_790;
const legacyGroup = -1_001_234_567_890;
const store = { id: "11111111-1111-1111-1111-111111111111", name: "Branch", utcOffset: "+07:00", timeZone: "Asia/Jakarta" };

function event(text: string, userId = firstUser, chatId = userId, secret = "test-secret") {
  return {
    headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify({ message: {
      text,
      from: { id: userId, is_bot: false },
      chat: { id: chatId, type: chatId < 0 ? "supergroup" : "private" },
    } }),
  };
}

function reply() {
  return JSON.parse(calls.send.mock.lastCall?.[1].body);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "test-secret");
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  vi.stubEnv("TELEGRAM_ALLOWED_CHAT_ID", String(legacyGroup));
  vi.stubGlobal("fetch", calls.send);
  calls.settings.mockResolvedValue({ data: { allowed_user_ids: [firstUser, secondUser] }, error: null });
  calls.stores.mockResolvedValue([store]);
  calls.sync.mockResolvedValue({ status: "success", date: "2026-12-08", transactionCount: 8, itemCount: 10 });
  calls.send.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POS Telegram access", () => {
  it("allows multiple saved users to list stores and backfill an explicit date", async () => {
    expect((await handler(event("/stores"))).statusCode).toBe(200);
    expect(reply()).toEqual({ chat_id: firstUser, text: "11111111 — Branch (+07:00)" });

    expect((await handler(event("/sync 11111111 2026-12-08", secondUser))).statusCode).toBe(200);
    expect(calls.sync).toHaveBeenCalledWith(store, "2026-12-08", { force: true, trigger: "telegram" });
    expect(reply()).toMatchObject({ chat_id: secondUser, text: expect.stringContaining("8 transactions") });
  });

  it("explains missing access in private chats and withholds store data from groups", async () => {
    const unknownUser = firstUser + 99;
    await handler(event("/stores", unknownUser));
    expect(reply()).toEqual({ chat_id: unknownUser, text: expect.stringContaining(`Telegram ID ${unknownUser}`) });
    await handler(event("/stores", firstUser, legacyGroup));
    expect(calls.send).toHaveBeenCalledTimes(1);
    expect(calls.stores).not.toHaveBeenCalled();
  });

  it("preserves the legacy chat until settings are saved and honors an explicitly empty list", async () => {
    calls.settings.mockResolvedValueOnce({ data: null, error: null });
    await handler(event("/stores", firstUser, legacyGroup));
    expect(reply().chat_id).toBe(legacyGroup);
    calls.settings.mockResolvedValueOnce({ data: { allowed_user_ids: [] }, error: null });
    await handler(event("/stores", firstUser, legacyGroup));
    expect(calls.send).toHaveBeenCalledTimes(1);
  });

  it("rejects the wrong webhook secret and fails closed if settings cannot be read", async () => {
    expect((await handler(event("/stores", firstUser, firstUser, "wrong-secret"))).statusCode).toBe(401);
    expect(calls.settings).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    calls.settings.mockResolvedValueOnce({ data: null, error: { code: "PGRST205" } });
    await handler(event("/stores", firstUser, legacyGroup));
    expect(calls.stores).not.toHaveBeenCalled();
    expect(calls.send).not.toHaveBeenCalled();
  });

  it("replies when authorized sync fails without exposing the internal error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    calls.sync.mockRejectedValueOnce(new Error("Internal credentials error"));
    expect((await handler(event("/sync"))).statusCode).toBe(200);
    expect(reply().text).toContain("POS sync failed");
    expect(reply().text).not.toContain("Internal credentials error");
  });

  it("routes a Function URL request without running scheduled POS or staffing work", async () => {
    const context = { getRemainingTimeInMillis: vi.fn(() => 58_000) };
    const requestContext = { http: { method: "POST" } };
    expect(await worker({ ...event("/stores"), requestContext }, context)).toMatchObject({ statusCode: 200 });
    expect(reply()).toMatchObject({ chat_id: firstUser, text: expect.stringContaining("Branch") });
    expect(await worker({ ...event("/stores", firstUser, firstUser, "bad-secret"), requestContext }, context)).toMatchObject({ statusCode: 401 });
    expect(await worker({ ...event("/stores"), requestContext: { http: { method: "GET" } } }, context)).toMatchObject({ statusCode: 405 });
    expect(calls.settings).toHaveBeenCalledOnce();
    expect(calls.staffing).not.toHaveBeenCalled();
    expect(calls.scheduledSync).not.toHaveBeenCalled();
    expect(context.getRemainingTimeInMillis).not.toHaveBeenCalled();
  });
});
