import { expect, it } from "vitest";
import { findCatalogueUsage } from "@/lib/catalogue-usage";
import type { Ingredient } from "@/lib/catalogue-products/model";

function ingredient(kind: Ingredient["kind"], ingredientId: string): Ingredient {
  return { kind, ingredientId, quantity: 1, uom: "pcs" };
}

const catalog = {
  products: [
    { id: "beef", name: "Prep Beef", isActive: true, ingredients: [ingredient("item", "beef")] },
    { id: "rice", name: "Beef Rice", isActive: true, ingredients: [ingredient("product", "beef"), ingredient("product", "beef")] },
    { id: "combo", name: "Beef Combo", isActive: false, ingredients: [ingredient("product", "rice"), ingredient("product", "beef")] },
    { id: "tea", name: "Tea", isActive: true, ingredients: [ingredient("item", "tea-leaves")] },
  ],
  menus: [
    { id: "beef", name: "Extra Beef", isActive: true, productId: "beef" },
    { id: "combo", name: "Combo", isActive: false, productId: "combo" },
    { id: "tea", name: "Tea", isActive: true, productId: "tea" },
  ],
};

it("follows nested recipes and lists each Product and Menu once", () => {
  const usage = findCatalogueUsage({ kind: "item", id: "beef" }, catalog);
  expect(usage.products.map(({ id, via }) => [id, via])).toEqual([
    ["beef", undefined], ["combo", "Prep Beef"], ["rice", "Prep Beef"],
  ]);
  expect(usage.menus.map(({ id, via, isActive }) => [id, via, isActive])).toEqual([
    ["combo", "Beef Combo", false], ["beef", "Prep Beef", true],
  ]);
});

it("distinguishes Item and Product IDs and shows direct Menu links for Products", () => {
  const usage = findCatalogueUsage({ kind: "product", id: "beef" }, catalog);
  expect(usage.products.map(product => product.id)).toEqual(["combo", "rice"]);
  expect(usage.menus.map(({ id, via }) => [id, via])).toEqual([["beef", undefined], ["combo", "Beef Combo"]]);
  expect(findCatalogueUsage({ kind: "item", id: "unused" }, catalog)).toEqual({ products: [], menus: [] });
});

it("shows variants that depend on a Menu entry, independently of their recipes", () => {
  const menus = [...catalog.menus, { id: "large", name: "Large", isActive: true, productId: "rice", parentMenuId: "beef" }];
  expect(findCatalogueUsage({ kind: "menu", id: "beef" }, { ...catalog, menus })).toEqual({
    products: [], menus: [{ id: "large", name: "Large", isActive: true }],
  });
});
