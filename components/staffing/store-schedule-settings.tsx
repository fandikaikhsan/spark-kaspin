"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type MouseEventHandler } from "react";
import { DetailBreadcrumb } from "../detail-heading";
import { ScheduleSettingsForm } from "./schedule-settings-editor";
import type { StaffingStore } from "@/lib/staffing/model";
import type { ScheduleSettings } from "@/lib/staffing/schedule";

export function StoreScheduleSettings({ stores, initialStore }: { stores: StaffingStore[]; initialStore?: string }) {
  const router = useRouter();
  const store = stores.find(s => s.id === initialStore)?.id || stores[0]?.id || "";
  const [switching, startSwitch] = useTransition();
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<(ScheduleSettings & { store: StaffingStore }) | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [dirty, setDirty] = useState(false), [reload, setReload] = useState(0);
  useEffect(() => {
    if (!store) return;
    const controller = new AbortController(); setData(null); setError(""); setNotice(""); setDirty(false);
    fetch(`/api/staffing/schedule/settings?store=${store}`, { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (response.status === 401) { window.location.assign("/login?next=%2Fstaffing%2Fsettings%3Fsection%3Dschedule"); return; }
      const value = await response.json(); if (!response.ok) throw new Error(value.error || "Pengaturan belum dapat dimuat.");
      if (!controller.signal.aborted) setData(value);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [store, reload]);
  const canLeave = () => !saving && (!dirty || window.confirm("Ada pengaturan yang belum disimpan. Buang perubahan?"));
  const confirmLeave: MouseEventHandler<HTMLAnchorElement> = event => { if (!canLeave()) event.preventDefault(); };
  const parent = { label: "Schedule", destination: {
    href: store ? "/staffing/schedule?" + new URLSearchParams({ store }) : "/staffing/schedule", onClick: confirmLeave,
  } };
  return <div className="store-schedule-settings">
    <DetailBreadcrumb section="Staffing" parents={[{ label: "Configuration" }, parent]} back={parent} disabled={saving || switching} />
    <div className="ops-filterbar"><label>Store<select value={store} disabled={saving || switching} onChange={event => {
      const next = event.target.value;
      if (canLeave()) startSwitch(() => router.replace("/staffing/settings?" + new URLSearchParams({ section: "schedule", store: next }), { scroll: false }));
    }}>{stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{data && <span className="ops-muted store-schedule-timezone" aria-label="Zona waktu">{data.store.time_zone}</span>}</div>
    {notice && <p className="planner-alert" role="status">{notice}</p>}{error && <p className="ops-error" role="alert">{error} <button type="button" className="ops-link" onClick={() => setReload(n => n + 1)}>Muat ulang</button></p>}
    {!stores.length ? <p className="ops-empty">Belum ada store aktif dalam cakupan akses Anda.</p> : (!data || data.store.id !== store) && !error ? <p role="status" className="ops-muted">Memuat pengaturan…</p> : data && <section className="store-schedule-editor"><ScheduleSettingsForm key={`${store}/${data.settings_version}`} store={data.store} settings={data} onDirtyChange={setDirty} onBusyChange={setSaving} onSaved={result => { setData({ ...data, ...result }); setNotice("Pengaturan store tersimpan."); }} /></section>}
  </div>;
}
