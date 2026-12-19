import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StockOpnamePage } from "@/components/stock-opname";
import { ReceivingPage } from "@/components/receiving";
import type { Store } from "@/lib/stores";
import { originalStockSections, ORIGINAL_STOCK_FORM_ID, type StockForm } from "@/lib/stock-opname/forms";
const stores:Store[]=[{id:"00000000-0000-4000-8000-000000000001",name:"Sarkop Palu",timeZone:"Asia/Makassar",utcOffset:"+08:00",active:true,isDefault:true}];
const form:StockForm={id:ORIGINAL_STOCK_FORM_ID,name:"Daily stock opname",active:true,revision:1,updatedAt:"2026-11-04T00:00:00Z",sections:originalStockSections()};
describe("Standalone employee forms",()=>{
  it("shows Mulai Hitung before exposing the counting questions",()=>{
    const html=renderToStaticMarkup(<StockOpnamePage stores={stores} initialForms={[form]} initialFormId={form.id} initialError={null}/>);
    expect(html).toContain(">Mulai Hitung</button>");
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain("Kemiri");
    expect(html).not.toContain(">Selesai</button>");
  });
  it("renders the stock questions, progress bar and final Selesai in the form preview",()=>{
    const html=renderToStaticMarkup(<StockOpnamePage stores={stores} initialForms={[form]} initialFormId={form.id} initialError={null} preview/>);
    expect(html).toContain('role="progressbar"');expect(html).toContain('aria-valuemax="40"');
    expect(html).toContain("Untuk menentukan jumlah prep besok.");expect(html).toContain("Hitung dan isi sesuai satuan.");
    expect(html).toContain(">Selesai</button>");
    for(const text of ['<nav','href=','<img','role="tab"','type="time"','type="date"','0 / 40','Riwayat','Operasional toko'])expect(html).not.toContain(text);
    expect(html.indexOf(">Selesai</button>")).toBeGreaterThan(html.indexOf('Kemiri'));
  });
  it("asks employees to choose among multiple active forms before showing questions",()=>{
    const html=renderToStaticMarkup(<StockOpnamePage stores={stores} initialForms={[form,{...form,id:"00000000-0000-4000-8000-000000000041",name:"Beef check"},{...form,id:"00000000-0000-4000-8000-000000000042",name:"Hidden form",active:false}]} initialError={null}/>);
    expect(html).toContain("Pilih formulir");expect(html).toContain("Daily stock opname");expect(html).toContain("Beef check");expect(html).not.toContain("Hidden form");expect(html).not.toContain("Bayam Krispi");expect(html).not.toContain(">Selesai</button>");
  });
  it("renders the branch and receiver before photos and keeps optional shipping collapsed",()=>{
    const html=renderToStaticMarkup(<ReceivingPage employeeMode stores={stores} items={[{id:"BEEF",name:"Beef",baseUom:"g",purchaseUnitName:"pack",updatedAt:"2026-10-24T00:00:00Z"}]} initialReceivings={[]} initialError={null}/>);
    expect(html).toContain('role="combobox"');expect(html).toContain('Satuan barang 1');expect(html).toContain("Tambahkan barang");expect(html).toContain(">Selesai</button>");
    expect(html).toContain('placeholder="Total harga (Rp)"');expect(html).toContain('placeholder="Tulis nama barang..."');
    expect(html).toContain("Pilih foto nota pembelian");expect(html).toContain("Pilih foto barang diterima");
    expect(html.indexOf('aria-label="Pilih Cabang"')).toBeLessThan(html.indexOf('aria-label="Siapa yang menerima?"'));
    expect(html.indexOf('aria-label="Siapa yang menerima?"')).toBeLessThan(html.indexOf("Foto penerimaan"));
    expect(html).toMatch(/<h2[^>]*id="receiving-shipping-heading"[^>]*><label[^>]*><input[^>]*type="checkbox"[^>]*\/?\s*>Ongkir<\/label><\/h2>/);
    expect(html.indexOf("Total barang")).toBeLessThan(html.indexOf('id="receiving-shipping-heading"'));
    expect(html).toContain('placeholder="Tulis catatan (opsional)"');
    for(const text of ['<nav','href=','role="tab"','Riwayat','purchasePrice','salesPrice','Ambil foto','Apakah ada pajak?','Apakah ada ongkir?','placeholder="Masukkan ongkir (Rp)"'])expect(html).not.toContain(text);
  });
});
