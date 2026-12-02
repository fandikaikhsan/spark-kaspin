import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { netSales, receiptDiscount } from "@/lib/analytics/pricing";
import { normalizeTransactions } from "@/lib/pos/normalize";
import { ReceiptCard } from "@/components/dashboard-charts";
import type { TransactionReceipt } from "@/lib/analytics/types";

describe("discounted receipts", () => {
  it("keeps employee meals at zero without removing their quantities", () => {
    const result=normalizeTransactions([{kode:"meal",no_struk:65,timestamp:"2026-12-02 11:09:00",sub_total:60000,grand_total:0,diskon:60000,nama_diskon:"Employee meal",pajak:0,tipe_pembayaran:"tunai",data_transaksi:[{kode_barang:"food",nama_barang:"Food",kategori:"Food",banyak_barang:1,harga_jual:60000,sub_total:60000,jumlah_retur:0,is_retur:false}]}],"store","+08:00");
    expect(result.transactions[0]).toMatchObject({discount_amount:60000,discount_name:"Employee meal",tax_amount:0,grand_total:0});
    expect(result.items[0]).toMatchObject({quantity:1,gross_sales:60000});
    expect(netSales(60000,0,60000)).toBe(0);
  });
  it("separates receipt discount from tax and preserves unknown metadata",()=>{
    expect(netSales(100000,88000,20000)).toBe(80000);
    expect(netSales(100000,110000,0)).toBe(100000);
    expect(netSales(100000,0,null)).toBe(0);
    expect(receiptDiscount(100000,88000,20000)).toBe(20000);
    expect(receiptDiscount(100000,110000,null)).toBe(0);
  });
  const receipt:TransactionReceipt={transactionCode:"meal",receiptNumber:65,businessDate:"2026-12-02",occurredAt:"2026-12-02T03:09:00Z",subtotal:60000,grandTotal:0,discountAmount:60000,discountName:"Employee meal",taxAmount:0,paymentType:"tunai",items:[]};
  it("highlights discounted tickets and shows the POS label, amount, and actual zero total",()=>{
    const html=renderToStaticMarkup(<ReceiptCard transaction={receipt} timeZone="Asia/Makassar" isNew={false}/>);
    expect(html).toContain("receipt-discounted");expect(html).toContain("100% discount");expect(html).toContain("Employee meal");expect(html).toContain("60.000");expect(html).toMatch(/Total<\/span><strong>Rp\s*0/);
  });
  it("leaves regular tickets without a discount badge",()=>{
    const html=renderToStaticMarkup(<ReceiptCard transaction={{...receipt,grandTotal:66000,discountAmount:0,taxAmount:6000}} timeZone="Asia/Makassar" isNew={false}/>);
    expect(html).not.toContain('class="discount-badge"');expect(html).not.toContain("receipt-discounted");
  });
});
