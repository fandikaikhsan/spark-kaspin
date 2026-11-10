import type { Metadata } from "next";
import { StockOpnamePage } from "@/components/stock-opname";
import { listStores, type Store } from "@/lib/stores";
import { listStockForms } from "@/lib/stock-opname/form-service";
import type { StockForm } from "@/lib/stock-opname/forms";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Stock opname · Sarkop", robots: { index: false, follow: false } };
export default async function EmployeeStockOpname() {
  let stores: Store[] = [], forms: StockForm[] = [], error: string | null = null;
  try { [stores,forms] = await Promise.all([listStores(true),listStockForms(true)]); }
  catch { error = "Formulir belum tersedia. Hubungi pengelola toko atau muat ulang halaman."; }
  return <StockOpnamePage stores={stores} initialForms={forms} initialError={error} />;
}
