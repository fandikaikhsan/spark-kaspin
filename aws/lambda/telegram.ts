import { timingSafeEqual } from "node:crypto";
import { refreshIntervalSeconds } from "../../lib/env";
import { readPosTelegramSettings } from "../../lib/pos/telegram-settings";
import { businessDateForTimeZone, listStores, type Store } from "../../lib/stores";
import { syncPosDate } from "../../lib/sync";

type FunctionUrlEvent = {
  body?: string | null;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
};

type TelegramUpdate = {
  message?: {
    chat: { id: number; type: string };
    from?: { id: number; is_bot: boolean };
    text?: string;
  };
};

type FunctionUrlResponse = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

function response(statusCode: number, payload: object): FunctionUrlResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  };
}

function header(event: FunctionUrlEvent, name: string): string | undefined {
  const target = name.toLowerCase();
  const match = Object.entries(event.headers || {}).find(([key]) => key.toLowerCase() === target);
  return match?.[1];
}

async function sendTelegramMessage(chatId: number, text: string) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) throw new Error("TELEGRAM_BOT_TOKEN is not configured");

  const result = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });

  if (!result.ok) throw new Error(`Telegram sendMessage failed with HTTP ${result.status}`);
}

function findStore(stores: Store[], identifier: string): Store | null {
  const normalized = identifier.toLowerCase();
  const matches = stores.filter(
    (store) => store.id.startsWith(identifier) || store.name.toLowerCase() === normalized,
  );
  return matches.length === 1 ? matches[0] : null;
}

const commands = new Set(["/start", "/stores", "/status", "/sync"]);
const help = "Commands: /stores, /sync <store-id> [YYYY-MM-DD], and /status";

async function commandReply(command: string, firstArgument?: string, secondArgument?: string) {
  if (command === "/start" || !commands.has(command)) return help;

  const stores = await listStores(true);
  if (command === "/stores") {
    return stores.map(store => `${store.id.slice(0, 8)} — ${store.name} (${store.utcOffset})`).join("\n") ||
      "No active stores configured.";
  }
  if (command === "/status") {
    const lines = stores.map(store => `${store.name}: ${businessDateForTimeZone(store.timeZone)} (${store.utcOffset})`);
    return `POS bot is reachable. Configured polling interval: ${refreshIntervalSeconds()} seconds.\n${lines.join("\n")}`;
  }

  if (!stores.length) return "No active stores are configured.";

  let store: Store | null = stores.length === 1 ? stores[0] : null;
  let requestedDate: string | undefined;
  if (stores.length === 1 && firstArgument?.match(/^\d{4}-\d{2}-\d{2}$/)) {
    requestedDate = firstArgument;
  } else if (firstArgument) {
    store = findStore(stores, firstArgument);
    requestedDate = secondArgument;
  }
  if (!store) return "Choose a store: /sync <store-id> [YYYY-MM-DD]. Use /stores to list IDs.";

  const date = requestedDate || businessDateForTimeZone(store.timeZone);
  const result = await syncPosDate(store, date, { force: true, trigger: "telegram" });
  return `${store.name}: sync ${result.status} for ${result.date}: ${result.transactionCount} transactions, ${result.itemCount} item lines.`;
}

export async function handler(event: FunctionUrlEvent): Promise<FunctionUrlResponse> {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const suppliedSecret = header(event, "x-telegram-bot-api-secret-token");
  const expected = Buffer.from(expectedSecret ?? "");
  const supplied = Buffer.from(suppliedSecret ?? "");
  if (!expected.length || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return response(401, { error: "Unauthorized" });
  }

  try {
    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body || "", "base64").toString("utf8")
      : event.body || "{}";
    const update = JSON.parse(rawBody) as TelegramUpdate;
    const message = update.message;
    if (typeof message?.text !== "string" || !Number.isSafeInteger(message.chat?.id)) {
      return response(200, { ok: true });
    }
    const chatId = message.chat.id;
    const privateUserId = message.chat.type === "private" && chatId > 0 &&
      message.from?.id === chatId && !message.from.is_bot ? chatId : null;
    const [command, firstArgument, secondArgument] = message.text.trim().split(/\s+/, 3);

    const { data: settings, error } = await readPosTelegramSettings();
    if (error) {
      console.error("Could not load POS bot access settings", { code: error.code });
      if (privateUserId !== null && commands.has(command)) {
        await sendTelegramMessage(chatId, "Could not check POS bot access. Ask an admin to check the POS Telegram Lambda logs.");
      }
      return response(200, { ok: true });
    }

    // Keep the old chat during rollout. An explicitly saved empty list also replaces it.
    const legacyChatId = Number(process.env.TELEGRAM_ALLOWED_CHAT_ID);
    const allowed = settings
      ? privateUserId !== null && settings.allowed_user_ids.includes(privateUserId)
      : Number.isSafeInteger(legacyChatId) && legacyChatId !== 0 && chatId === legacyChatId;
    if (!allowed) {
      if (privateUserId !== null && commands.has(command)) {
        await sendTelegramMessage(chatId, `POS bot access is disabled for Telegram ID ${privateUserId}. Ask a dashboard admin to add your ID in Settings → Telegram.`);
      }
      return response(200, { ok: true });
    }

    let reply: string;
    try {
      reply = await commandReply(command, firstArgument, secondArgument);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "POS command failed";
      console.error("POS Telegram command failed", { command, message: errorMessage });
      reply = command === "/sync"
        ? "POS sync failed. Ask an admin to check the Kasir Pintar credentials and POS Telegram Lambda logs."
        : "Could not load the POS stores. Ask an admin to check the POS Telegram Lambda logs.";
    }
    await sendTelegramMessage(chatId, reply);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Telegram handler failed";
    console.error("Telegram webhook failed", { message: errorMessage });
    return response(500, { error: "Webhook processing failed" });
  }

  return response(200, { ok: true });
}
