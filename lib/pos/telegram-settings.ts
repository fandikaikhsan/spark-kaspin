import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export type PosTelegramSettings = {
  allowed_user_ids: number[];
  revision: string | null;
};

const table = "pos_telegram_settings";
const columns = "allowed_user_ids,revision";

export function readPosTelegramSettings() {
  return getSupabaseAdmin().from(table).select(columns).eq("singleton", true).maybeSingle();
}

export function savePosTelegramSettings(allowedUserIds: number[], revision: string | null) {
  const settings = getSupabaseAdmin().from(table);
  const changes = { allowed_user_ids: allowedUserIds, revision: randomUUID() };
  const write = revision === null
    ? settings.insert(changes)
    : settings.update(changes).eq("singleton", true).eq("revision", revision);
  return write.select(columns).maybeSingle();
}
