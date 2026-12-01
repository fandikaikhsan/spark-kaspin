import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const calls = vi.hoisted(() => ({ dashboard: vi.fn(), stores: vi.fn(), users: vi.fn(), redirect: vi.fn((path: string) => { throw new Error(`REDIRECT:${path}`); }) }));
vi.mock("@/lib/staffing/service", () => ({ staffingDashboard: calls.dashboard }));
vi.mock("@/lib/store-admin", () => ({ listStoreAdminSummaries: calls.stores }));
vi.mock("@/lib/users", () => ({ listUsers: calls.users }));
vi.mock("@/components/staffing/settings", () => ({ StaffingSettings: () => null }));
vi.mock("next/navigation", () => ({ redirect: calls.redirect }));
import SettingsPage from "@/app/staffing/settings/page";
import LegacyStoreSettingsPage from "@/app/staffing/stores/settings/page";
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("React", React); calls.stores.mockResolvedValue([{ id: "admin-store" }]); calls.users.mockResolvedValue([{ id: "admin-user" }]); });
afterEach(() => vi.unstubAllGlobals());
describe("scheduling settings within central settings", () => {
  it("keeps scoped manager settings available without loading administrative stores or users", async () => {
    calls.dashboard.mockResolvedValue({ canConfigure: false, stores: [{ id: "scoped-store" }] });
    const view = await SettingsPage({ searchParams: Promise.resolve({ section: "schedule", store: "scoped-store" }) });
    expect(view.props).toMatchObject({ section: "schedule", storeId: "scoped-store", initialStores: [], initialUsers: [] });
    expect(calls.stores).not.toHaveBeenCalled(); expect(calls.users).not.toHaveBeenCalled();
  });
  it("routes managers requesting administrative sections to their scheduling settings", async () => {
    calls.dashboard.mockResolvedValue({ canConfigure: false });
    await expect(SettingsPage({ searchParams: Promise.resolve({ section: "users" }) })).rejects.toThrow("REDIRECT:/staffing/settings?section=schedule");
    expect(calls.stores).not.toHaveBeenCalled(); expect(calls.users).not.toHaveBeenCalled();
  });
  it("retains the full settings data for administrators and the selected store", async () => {
    calls.dashboard.mockResolvedValue({ canConfigure: true });
    const view = await SettingsPage({ searchParams: Promise.resolve({ section: "schedule", store: "chosen" }) });
    expect(view.props).toMatchObject({ section: "schedule", storeId: "chosen", initialStores: [{ id: "admin-store" }], initialUsers: [{ id: "admin-user" }] });
  });
  it("preserves existing bookmarked store links through a redirect", async () => {
    await expect(LegacyStoreSettingsPage({ searchParams: Promise.resolve({ store: "chosen" }) })).rejects.toThrow("REDIRECT:/staffing/settings?section=schedule&store=chosen");
  });
});
