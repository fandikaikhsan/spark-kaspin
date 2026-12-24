import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Operation } from "@/lib/operations/inventory-model";

const fixtures = vi.hoisted(() => ({
  posting: null as null | { posted_at: string; issues: string[] },
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    rpc: fixtures.rpc,
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        maybeSingle: async () => ({ data: fixtures.posting, error: null }),
        then: (resolve: (value: { data: unknown; error: null }) => void) => resolve({ data: table === "pos_transaction_items"
          ? [{ line_number: 1, item_code: "BEEF", item_name: "Nasi Beef Shortplate", quantity: 2, returned_quantity: 0 }]
          : [{ item_id: "beef", item_name: "Beef Shortplate", quantity_delta: "-210", main_unit: "g" }], error: null }),
      };
      return query;
    },
  }),
}));

import { loadSaleInventory } from "@/lib/operations/inventory-sale-preview";

const operation = { storeId: "palu", sourceId: "sale-1" } as Operation;
beforeEach(() => { fixtures.posting = null; fixtures.rpc.mockReset(); });

describe("Inventory sale details", () => {
  it("shows the authoritative SQL deduction preview for an unposted receipt", async () => {
    fixtures.rpc.mockResolvedValue({ data: { movements: [], issues: ["Unmapped POS item."] }, error: null });
    const result = await loadSaleInventory(operation);
    expect(fixtures.rpc).toHaveBeenCalledWith("inventory_sale_plan", { p_store: "palu", p_code: "sale-1" });
    expect(result.issues).toEqual(["Unmapped POS item."]);
    expect(result.sale?.postedAt).toBeUndefined();
  });

  it("reads persisted ledger rows without re-expanding a posted recipe", async () => {
    fixtures.posting = { posted_at: "2026-12-23T01:00:00Z", issues: [] };
    const result = await loadSaleInventory(operation);
    expect(fixtures.rpc).not.toHaveBeenCalled();
    expect(result.movements).toEqual([{ key: "beef", name: "Beef Shortplate", quantity: -210, unit: "g" }]);
    expect(result.sale?.postedAt).toBe(fixtures.posting.posted_at);
  });
});
