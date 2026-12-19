import { describe, expect, it, vi } from "vitest";
import type { Operation } from "@/lib/operations/inventory-model";

const fixtures = vi.hoisted(() => {
  const recipes = {
    rice: { recipe: { yieldQty: 1, yieldFactor: 1, ingredients: [
      { kind: "product", referenceId: "prep", quantity: 60, factor: 1 },
      { kind: "item", referenceId: "beef", quantity: 5, factor: 1 },
    ] } },
    prep: { recipe: { yieldQty: 600, yieldFactor: 1, ingredients: [
      { kind: "item", referenceId: "beef", quantity: 1000, factor: 1 },
    ] } },
  };
  return { recipes, at: vi.fn() };
});

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      const queries: Record<string, unknown> = {
        pos_transaction_items: [
          { line_number: 1, item_code: "BEEF", item_name: "Nasi Beef Shortplate", quantity: 2, returned_quantity: 0 },
          { line_number: 2, item_code: "UNKNOWN", item_name: "Unknown ticket item", quantity: 1, returned_quantity: 0 },
        ],
        menu_offerings: [{ external_code: "BEEF", menu_id: "nasi" }],
        menu_entries: [{ id: "nasi", quantity: 1, product_id: "rice", product_unit_id: "portion" }],
        catalog_product_units: { conversion: 1 },
        items: [{ id: "beef", name: "Beef Shortplate", base_uom: "g" }],
      };
      let product = "";
      const query = {
        select: () => query,
        eq: (_key: string, value: string) => { if (_key === "product_id") product = value; return query; },
        lte: (key: string, value: string) => { fixtures.at(key, value); return query; },
        in: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: () => Promise.resolve({ data: table === "product_recipe_history" ? fixtures.recipes[product as keyof typeof fixtures.recipes] : queries[table], error: null }),
        then: (resolve: (value: { data: unknown; error: null }) => void) => resolve({ data: queries[table], error: null }),
      };
      return query;
    },
  }),
}));

import { previewSaleDeductions } from "@/lib/operations/inventory-sale-preview";

describe("Inventory sale previews", () => {
  it("expands timestamped nested yields, combines the raw ingredient, and flags unmapped lines", async () => {
    const operation = {
      storeId: "palu", sourceId: "sale-1", effectiveAt: "2026-12-16T01:00:00Z",
    } as Operation;
    const preview = await previewSaleDeductions(operation);
    expect(fixtures.at).toHaveBeenCalledTimes(2);
    expect(fixtures.at).toHaveBeenCalledWith("saved_at", operation.effectiveAt);
    expect(preview.movements).toEqual([{ key: "beef", name: "Beef Shortplate", quantity: -210, unit: "g" }]);
    expect(preview.issues).toEqual(["Unmapped POS item: Unknown ticket item (UNKNOWN)."]);
  });
});
