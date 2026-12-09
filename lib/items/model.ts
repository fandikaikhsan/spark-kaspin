export const BASE_UNITS = ["g", "kg", "ml", "l", "pcs"] as const;
type StandardUnit = typeof BASE_UNITS[number];
// Main units and pack names belong to an item, not to a global unit catalogue.
export type BaseUnit = string;
export type ItemUnit = { id?: string; name: string; conversion: number; isActive: boolean; isMain?: boolean; used?: boolean };
export type ItemPurchaseReference = { supplier: string; unitName: string; quantity: number; price: number };

export const BASE_UNIT_LABELS: Record<BaseUnit, string> = {
  g: "Grams (g)", kg: "Kilograms (kg)", ml: "Millilitres (ml)", l: "Litres (l)", pcs: "Pieces (pcs)",
};

export type ItemInput = {
  id?: string;
  supplier?: string;
  name: string;
  categoryId?: string | null;
  baseUom: BaseUnit;
  purchasePrice: number;
  purchaseQuantity: number;
  purchaseUnitName: string;
  purchaseConversion: number;
  cost?: number;
  units?: ItemUnit[];
  updatedAt?: string;
  notes?: string;
  purchasing?: ItemPurchaseReference[];
};

export type Item = ItemInput & { id: string; purchaseUnitId: string; updatedAt: string; isActive?: boolean; mainUnitLocked?: boolean; canDelete?: boolean };

export class ItemError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** All contextual unit relations are stored as a direct factor to the main unit. */
export function unitConversion(amount:number,inverse=false):number {
  if(!Number.isFinite(amount)||amount<=0)throw new ItemError("Unit conversion must be positive");
  const factor=inverse?1/amount:amount;
  if(!Number.isFinite(factor)||factor<1e-9||factor>1e12)throw new ItemError("Unit conversion is outside the supported range");
  return factor;
}

export function purchaseReferenceCost(reference:ItemPurchaseReference,units:ItemUnit[]):number {
  const unit=units.find(unit=>unit.name.toLowerCase()===reference.unitName.trim().toLowerCase());
  if(!unit)throw new ItemError("Choose an item unit for the first purchasing row");
  if(!Number.isFinite(reference.quantity)||reference.quantity<1e-9||reference.quantity>1e12)throw new ItemError("Enter a valid quantity for the first purchasing row");
  if(!Number.isFinite(reference.price)||reference.price<0||reference.price>1e12)throw new ItemError("Enter a valid price for the first purchasing row");
  const cost=reference.price/(reference.quantity*unitConversion(unit.conversion));
  if(!Number.isFinite(cost)||cost>1e12)throw new ItemError("Cost must be no more than 1 trillion. Check the first purchasing row and its conversion.");
  return cost;
}

const standardUnits: Record<string, { dimension: string; factor: number }> = {
  g: { dimension: "mass", factor: 1 }, kg: { dimension: "mass", factor: 1000 },
  ml: { dimension: "volume", factor: 1 }, l: { dimension: "volume", factor: 1000 },
  pcs: { dimension: "count", factor: 1 },
};

// null means the factor must be supplied explicitly for this item.
export function standardConversion(name: string, base: BaseUnit, allowItemSpecific = false): number | null {
  const unit = name.trim().toLowerCase();
  if (!BASE_UNITS.includes(unit as StandardUnit) || !standardUnits[base.trim().toLowerCase()]) return null;
  const from = standardUnits[unit];
  const to = standardUnits[base.trim().toLowerCase()];
  if (from.dimension !== to.dimension) {
    if (allowItemSpecific) return null;
    throw new ItemError(`${unit} cannot be converted to ${base}. Define an item-specific unit with a descriptive name.`);
  }
  return from.factor / to.factor;
}

export function parseItemId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)) {
    throw new ItemError("Item ID must be 1–80 characters: letters, numbers, dots, hyphens, or underscores");
  }
  return value;
}

export function parseItemInput(value: unknown): ItemInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ItemError("Item details are required");
  const input = value as Record<string, unknown>;
  const categoryId = input.categoryId;
  if (categoryId !== undefined && categoryId !== null &&
      (typeof categoryId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId))) {
    throw new ItemError("Choose an existing Item category");
  }
  const category = categoryId === undefined ? {} : { categoryId };
  if (input.id !== undefined && input.id !== null && typeof input.id !== "string") throw new ItemError("Item ID must be text");
  const id = typeof input.id === "string" && input.id.trim() ? parseItemId(input.id.trim()) : undefined;
  if (input.supplier !== undefined && input.supplier !== null && typeof input.supplier !== "string") throw new ItemError("Supplier must be text");
  const supplier = typeof input.supplier === "string" ? input.supplier.trim() : "";
  if (supplier.length > 1000) throw new ItemError("Supplier must be no more than 1,000 characters");
  function label(key: string, description: string, max: number) {
    const value = input[key];
    if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
      throw new ItemError(`${description} is required (maximum ${max} characters)`);
    }
    return value.trim();
  }
  function number(key: string, description: string, zeroAllowed = false) {
    const value = input[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value > 1e12 || value < (zeroAllowed ? 0 : 1e-9)) {
      throw new ItemError(`${description} must be ${zeroAllowed ? "zero or positive" : "at least 0.000000001"} and no more than 1 trillion`);
    }
    return value;
  }
  if (input.cost !== undefined || input.units !== undefined) {
    const baseUom = label("baseUom", "Main unit", 80);
    const enteredCost = number("cost", "Cost", true);
    if (!Array.isArray(input.units) || input.units.length < 1 || input.units.length > 100) throw new ItemError("Define between 1 and 100 units, including the main unit");
    const names = new Set<string>(), ids = new Set<string>();
    const units: ItemUnit[] = input.units.map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new ItemError("Invalid unit definition");
      const row = value as Record<string, unknown>;
      if (typeof row.name !== "string" || !row.name.trim() || row.name.trim().length > 80) throw new ItemError("Unit name is required (maximum 80 characters)");
      const name = row.name.trim(), key = name.toLowerCase();
      if (names.has(key)) throw new ItemError("Each unit needs a unique name, including archived units");
      names.add(key);
      if (typeof row.conversion !== "number" || !Number.isFinite(row.conversion) || row.conversion < 1e-9 || row.conversion > 1e12) throw new ItemError("Unit conversion must be positive and no more than 1 trillion");
      if (typeof row.isActive !== "boolean") throw new ItemError("Choose whether the unit is active");
      if (row.id !== undefined && (typeof row.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id))) throw new ItemError("Invalid unit ID");
      if (row.id && ids.has(row.id as string)) throw new ItemError("Unit IDs must be unique");
      if (row.id) ids.add(row.id as string);
      const expected = standardConversion(name, baseUom, true);
      if (expected !== null && row.conversion !== expected) throw new ItemError(`1 ${name} must equal ${expected} ${baseUom}`);
      return { ...(row.id ? { id: row.id as string } : {}), name, conversion: row.conversion, isActive: row.isActive };
    });
    const main = units.find(unit => unit.name.toLowerCase() === baseUom.toLowerCase());
    if (!main || main.conversion !== 1 || !main.isActive) throw new ItemError("The main unit must be active and equal 1");
    if (input.updatedAt !== undefined && (typeof input.updatedAt !== "string" || !Number.isFinite(Date.parse(input.updatedAt)))) throw new ItemError("Invalid item revision");
    if (input.notes !== undefined && (typeof input.notes !== "string" || input.notes.length>1000)) throw new ItemError("Notes must be text, no more than 1,000 characters");
    let purchasing: ItemPurchaseReference[] | undefined;
    if (input.purchasing !== undefined) {
      if (!Array.isArray(input.purchasing) || input.purchasing.length>50) throw new ItemError("Add no more than 50 purchasing references");
      purchasing=input.purchasing.map((value,index)=>{
        if (!value || typeof value!=="object" || Array.isArray(value)) throw new ItemError("Invalid purchasing reference");
        const row=value as Record<string,unknown>;
        if (typeof row.supplier!=="string" || row.supplier.trim().length>1000) throw new ItemError("Supplier must be text, no more than 1,000 characters");
        if (typeof row.unitName!=="string" || !units.some(unit=>unit.name.toLowerCase()===String(row.unitName).trim().toLowerCase())) throw new ItemError(`Choose an item unit for purchasing row ${index+1}`);
        for (const key of ["quantity","price"] as const) if(typeof row[key]!=="number" || !Number.isFinite(row[key]) || row[key]>1e12 || row[key]<(key==="price"?0:1e-9)) throw new ItemError(`Enter a valid ${key} for purchasing row ${index+1}`);
        return {supplier:row.supplier.trim(),unitName:row.unitName.trim(),quantity:row.quantity as number,price:row.price as number};
      });
    }
    // Purchasing references provide the interim cost until actual purchasing is connected.
    // Older clients/Products with no references retain their explicit cost.
    const cost=purchasing?.length?purchaseReferenceCost(purchasing[0],units):enteredCost;
    // Compatibility projection for existing recipes/receipts.
    return { ...(id ? { id } : {}), ...category, supplier, name: label("name", "Item name", 200), baseUom,
      cost, units, ...(input.updatedAt ? { updatedAt: input.updatedAt as string } : {}),
      ...(input.notes!==undefined?{notes:(input.notes as string).trim()}:{}), ...(purchasing!==undefined?{purchasing}:{}),
      purchasePrice: cost, purchaseQuantity: 1, purchaseUnitName: baseUom, purchaseConversion: 1 };
  }
  if (!BASE_UNITS.includes(input.baseUom as StandardUnit)) throw new ItemError("Choose a base unit: g, kg, ml, l, or pcs");
  const baseUom = input.baseUom as BaseUnit;
  let purchaseUnitName = label("purchaseUnitName", "Purchase unit", 80);
  const standard = standardConversion(purchaseUnitName, baseUom);
  const purchaseConversion = number("purchaseConversion", "Unit conversion");
  if (standard !== null) {
    purchaseUnitName = purchaseUnitName.toLowerCase();
    if (purchaseConversion !== standard) {
      throw new ItemError(`1 ${purchaseUnitName} must equal ${standard} ${baseUom}`);
    }
  }
  return {
    ...(id ? { id } : {}), ...category, supplier,
    name: label("name", "Item name", 200), baseUom,
    purchasePrice: number("purchasePrice", "Reference purchase price", true),
    purchaseQuantity: number("purchaseQuantity", "Purchase quantity"),
    purchaseUnitName, purchaseConversion,
  };
}

export function itemCost(input: Pick<ItemInput, "purchaseQuantity" | "purchaseConversion" | "purchasePrice" | "cost">) {
  const quantityBase = input.purchaseQuantity * input.purchaseConversion;
  return { quantityBase, unitCost: input.cost ?? input.purchasePrice / quantityBase };
}

export function itemUnits(item: Pick<Item, "baseUom" | "purchaseUnitName" | "purchaseConversion" | "units">): ItemUnit[] {
  if (item.units) return item.units;
  // Compatibility for pre-migration fixtures; persisted items always have units.
  const compatible: ItemUnit[] = BASE_UNITS.flatMap(name => { try { const conversion = standardConversion(name, item.baseUom); return conversion === null ? [] : [{ name, conversion, isActive: true }]; } catch { return []; } });
  if (!compatible.some(unit => unit.name.toLowerCase() === item.purchaseUnitName.toLowerCase())) compatible.push({ name: item.purchaseUnitName, conversion: item.purchaseConversion, isActive: true });
  return compatible;
}

export function itemUnitFactor(item: Pick<Item, "baseUom" | "purchaseUnitName" | "purchaseConversion" | "units">, name: string): number {
  const unit = itemUnits(item).find(unit => unit.name.toLowerCase() === name.trim().toLowerCase());
  if (!unit) throw new ItemError(`Define unit ${name} on this item first`);
  return unit.conversion;
}
