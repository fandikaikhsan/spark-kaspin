"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { PosTelegramSettings as Settings } from "@/lib/pos/telegram-settings";

const endpoint = "/api/pos/telegram-settings";

export function PosTelegramSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [userIds, setUserIds] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const [status, setStatus] = useState<{ text: string; error?: boolean; reload?: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (controller.signal.aborted) return;
        setSettings(data);
        setUserIds(data.allowed_user_ids.join("\n"));
      } catch (error) {
        if (controller.signal.aborted) return;
        setStatus({ text: error instanceof Error ? error.message : "Daftar akses belum dapat dimuat.", error: true, reload: true });
      }
    }
    void load();
    return () => controller.abort();
  }, [loadVersion]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || saving || status?.reload) return;
    setSaving(true);
    setStatus(null);
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userIds, revision: settings.revision }),
      });
      const data = await response.json();
      if (!response.ok) {
        setStatus({ text: data.error || "Daftar akses gagal disimpan.", error: true, reload: response.status === 409 });
        return;
      }
      setSettings(data);
      setUserIds(data.allowed_user_ids.join("\n"));
      setStatus({ text: "Daftar akses bot POS disimpan." });
    } catch {
      setStatus({ text: "Daftar akses gagal disimpan. Coba lagi.", error: true });
    } finally {
      setSaving(false);
    }
  }

  function reload() {
    setStatus(null);
    setSettings(null);
    setLoadVersion(version => version + 1);
  }

  return (
    <section className="ops-request" aria-labelledby="pos-telegram-title">
      <h3 id="pos-telegram-title">Akses bot POS</h3>
      <p className="ops-muted">Pengguna yang terdaftar dapat menjalankan /stores, /status, dan /sync untuk semua store melalui chat pribadi dengan bot POS.</p>
      {!settings && !status && <p className="ops-muted" role="status">Memuat daftar akses…</p>}
      {settings && (
        <form className="ops-form" onSubmit={save}>
          <fieldset disabled={saving}>
            <label>
              ID pengguna Telegram
              <textarea rows={4} value={userIds} onChange={event => setUserIds(event.target.value)} aria-describedby="pos-telegram-hint" />
              <small id="pos-telegram-hint">Satu ID per baris. Kosongkan daftar untuk menonaktifkan akses bot POS.</small>
            </label>
            {settings.revision === null && <p className="ops-muted">Penyimpanan pertama menggantikan chat Telegram yang sebelumnya dikonfigurasi di Lambda.</p>}
            <button type="submit" className="ops-button" disabled={status?.reload}>{saving ? "Menyimpan…" : "Simpan akses"}</button>
          </fieldset>
        </form>
      )}
      {status && <p className={status.error ? "ops-error" : "ops-success"} role={status.error ? "alert" : "status"}>{status.text}</p>}
      {status?.reload && <button type="button" className="ops-secondary" onClick={reload}>Muat ulang daftar</button>}
    </section>
  );
}
