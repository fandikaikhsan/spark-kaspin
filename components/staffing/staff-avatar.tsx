"use client";

import { useState, type ChangeEvent } from "react";
import Image from "next/image";

const photoUrl = (staffId: string) => "/api/staffing/profile-photo?staff=" + encodeURIComponent(staffId);

export function StaffAvatar({ staffId, name, version, size = 48 }: {
  staffId: string; name: string; version?: string | null; size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  const source = photoUrl(staffId) + (version ? "&version=" + encodeURIComponent(version) : "");
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return <span aria-hidden="true" style={{
    width: size, height: size, borderRadius: "50%", overflow: "hidden", flexShrink: 0, display: "inline-grid",
    placeItems: "center", background: "#e2ece6", color: "#22553f", fontWeight: 650,
  }}>
    {version && failed !== source
      ? <Image alt="" src={source} width={size} height={size} style={{ objectFit: "cover" }} unoptimized onError={() => setFailed(source)} />
      : initials}
  </span>;
}

export function StaffPhotoInput({ staffId, name }: { staffId: string; name: string }) {
  const [version, setVersion] = useState("profile");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
        throw new Error("Pilih foto JPEG, PNG, atau WebP hingga 8 MB.");
      }
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      const context = canvas.getContext("2d");
      const size = Math.min(bitmap.width, bitmap.height);
      try {
        if (!context || !size) throw new Error("Foto tidak dapat dibaca.");
        context.fillStyle = "#fffdf8";
        context.fillRect(0, 0, 256, 256);
        context.drawImage(bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, 256, 256);
      } finally {
        bitmap.close();
      }
      const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .83));
      if (!jpeg) throw new Error("Foto tidak dapat dibaca.");
      const response = await fetch(photoUrl(staffId), { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: jpeg });
      if (!response.ok) throw new Error((await response.json()).error || "Foto belum dapat disimpan.");
      setVersion(String(Date.now()));
      setMessage("Foto profil disimpan.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Foto belum dapat disimpan.");
    } finally {
      setBusy(false);
    }
  }

  return <div>
    <div className="ops-action-group"><StaffAvatar staffId={staffId} name={name} version={version} />
      <label>Foto profil<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={upload} /></label>
    </div>
    {message && <p role="status" className="ops-muted">{message}</p>}
    {error && <p role="alert" className="ops-error">{error}</p>}
  </div>;
}
