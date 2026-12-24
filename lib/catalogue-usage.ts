import type { MenuCatalog } from "@/lib/menu/model";

export type UsageTarget = { kind: "item" | "product" | "menu"; id: string };
type UsageEntry = { id: string; name: string; isActive: boolean; via?: string };
export type CatalogueUsage = { products: UsageEntry[]; menus: UsageEntry[] };
type UsageCatalog = {
  products: Pick<MenuCatalog["products"][number], "id" | "name" | "isActive" | "ingredients">[];
  menus: (Pick<MenuCatalog["menus"][number], "id" | "name" | "isActive" | "productId" | "itemId"> & { parentMenuId?: string | null })[];
};

export function findCatalogueUsage(target: UsageTarget, catalog: UsageCatalog): CatalogueUsage {
  const byUsage = (a: UsageEntry, b: UsageEntry) =>
    Number(Boolean(a.via)) - Number(Boolean(b.via)) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  if (target.kind === "menu") {
    const menus = catalog.menus.filter(menu => menu.parentMenuId === target.id)
      .map(({ id, name, isActive }) => ({ id, name, isActive }));
    return { products: [], menus: menus.sort(byUsage) };
  }
  const productsById = new Map(catalog.products.map(product => [product.id, product]));
  const parents = new Map<string, Set<string>>();
  for (const product of catalog.products) {
    for (const ingredient of product.ingredients) {
      const key = ingredient.kind + ":" + ingredient.ingredientId;
      const dependents = parents.get(key) ?? new Set<string>();
      dependents.add(product.id);
      parents.set(key, dependents);
    }
  }

  const root = target.kind + ":" + target.id;
  const visited = new Set([root]);
  const queue = [root];
  const products: UsageEntry[] = [];
  for (let index = 0; index < queue.length; index++) {
    const key = queue[index];
    for (const id of parents.get(key) ?? []) {
      const parentKey = "product:" + id;
      if (visited.has(parentKey)) continue;
      visited.add(parentKey);
      queue.push(parentKey);
      const product = productsById.get(id)!;
      const via = key === root ? undefined : productsById.get(key.slice("product:".length))?.name;
      products.push({ id, name: product.name, isActive: product.isActive, via });
    }
  }

  const menus = catalog.menus
    .filter(menu => visited.has(menu.itemId ? "item:" + menu.itemId : "product:" + menu.productId))
    .map(menu => ({
      id: menu.id,
      name: menu.name,
      isActive: menu.isActive,
      via: menu.itemId || !menu.productId || (target.kind === "product" && target.id === menu.productId) ? undefined : productsById.get(menu.productId)?.name,
    }));
  return { products: products.sort(byUsage), menus: menus.sort(byUsage) };
}
