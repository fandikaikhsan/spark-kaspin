"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { StaffingHeader } from "./navigation";
import { ScheduleSettingsForm } from "./schedule-settings-editor";
import type { StaffingStore } from "@/lib/staffing/model";
import type { ScheduleSettings } from "@/lib/staffing/schedule";

export function StoreScheduleSettings({ stores, initialStore, canConfigure }: { stores: StaffingStore[]; initialStore?: string; canConfigure: boolean }) {
  const [store, setStore] = useState(stores.find(s => s.id === initialStore)?.id || stores[0]?.id || "");
  const [data, setData] = useState<(ScheduleSettings & { store: StaffingStore }) | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [dirty, setDirty] = useState(false), [reload, setReload] = useState(0);
  useEffect(() => {
    if (!store) return;
    const controller = new AbortController(); setData(null); setError(""); setNotice(""); setDirty(false);
    fetch(`/api/staffing/schedule/settings?store=${store}`, { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (response.status === 401) { window.location.assign("/login?next=/staffing/stores/settings"); return; }
      const value = await response.json(); if (!response.ok) throw new Error(value.error || "Pengaturan belum dapat dimuat.");
      if (!controller.signal.aborted) setData(value);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [store, reload]);
  const canLeave = () => !dirty || window.confirm("Ada pengaturan yang belum disimpan. Buang perubahan?");
  return <main className="ops-shell store-schedule-settings"><StaffingHeader title="Pengaturan Store" subtitle="Sesi, warna, role, dan target staff untuk setiap store." current="store-settings" canConfigure={canConfigure} />
    <div className="ops-filterbar"><label>Store<select value={store} onChange={e => { if (canLeave()) setStore(e.target.value); }}>{stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{data && <span className="ops-muted">{data.store.time_zone}</span>}<Link className="ops-secondary" href="/staffing/schedule" onClick={e => { if (!canLeave()) e.preventDefault(); }}>Kembali ke jadwal</Link></div>
    {notice && <p className="planner-alert" role="status">{notice}</p>}{error && <p className="ops-error" role="alert">{error} <button type="button" className="ops-link" onClick={() => setReload(n => n + 1)}>Muat ulang</button></p>}
    {!stores.length ? <p className="ops-empty">Belum ada store aktif dalam cakupan akses Anda.</p> : !data && !error ? <p role="status" className="ops-muted">Memuat pengaturan…</p> : data && <section className="ops-panel"><ScheduleSettingsForm key={`${store}/${data.settings_version}`} store={data.store} settings={data} onDirtyChange={setDirty} onSaved={result => { setData({ ...data, ...result }); setNotice("Pengaturan store tersimpan."); }} /></section>}
  </main>;
}
