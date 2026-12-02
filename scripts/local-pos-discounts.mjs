// Read-only POS enrichment of receipts already present locally. Never refreshes
// credentials or writes production. Apply 20261202_pos_discounts.sql first.
import { pathToFileURL } from 'node:url';
import { assertLocalDatabase, execDatabase, redact } from './local-supabase.mjs';
import { productionEnvironment } from './local-supabase-utils.mjs';

const quote = value => "'" + value.replaceAll("'", "''") + "'";
export async function backfillDiscounts() {
 await assertLocalDatabase();
 const pending = await execDatabase(['psql','-X','-qAt','-v','ON_ERROR_STOP=1'], {label:'Find local receipts missing discount details',input:"select coalesce(json_agg(x),'[]') from (select store_id,business_date::text as date from pos_transactions where discount_amount is null group by store_id,business_date order by business_date desc,store_id) x;"});
 const dates = JSON.parse(pending.stdout.trim());
 if(!dates.length)return {updated:0,failed:0};
 const credentials = await execDatabase(['psql','-X','-qAt','-v','ON_ERROR_STOP=1'], {env:productionEnvironment(process.env),label:'Read current upstream credentials privately', input:"select coalesce(json_agg(x),'[]') from (select s.id,c.access_token from stores s join integration_credentials c on c.store_id=s.id and c.provider='pos' where s.active) x;"});
 const tokens = new Map(JSON.parse(credentials.stdout.trim()).map(s=>[s.id,s.access_token]));
 let updated=0,failed=0;
 for (const [index,day] of dates.entries()) {
  const token=tokens.get(day.store_id);
  if(!token){failed++;continue;}
  try {
   const [y,m,d]=day.date.split('-');
   const response=await fetch(`${process.env.BASE_URL.replace(/\/$/,'')}/api/web/laporan/penjualan/list-data-penjualan/${y}/${m}/${d}`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(45000)});
   if(!response.ok)throw Error(`POS HTTP ${response.status}`);
   const data=await response.json();
   if(data.status!=='success'||!Array.isArray(data.data))throw Error('Unexpected POS response');
   const rows=data.data.filter(t=>t.diskon!=null&&t.pajak!=null).map(t=>({code:t.kode,subtotal:Number(t.sub_total),grand_total:Number(t.grand_total),discount_amount:Number(t.diskon),discount_name:typeof t.nama_diskon==='string'?t.nama_diskon.trim():null,tax_amount:Number(t.pajak)}));
   if(rows.some(r=>![r.subtotal,r.grand_total,r.discount_amount,r.tax_amount].every(Number.isFinite)))throw Error('Invalid POS money value');
   const result=await execDatabase(['psql','-X','-qAt','-v','ON_ERROR_STOP=1'],{label:'Enrich matching local receipt pricing', input:`with updated as (update pos_transactions t set discount_amount=r.discount_amount,discount_name=nullif(r.discount_name,''),tax_amount=r.tax_amount from jsonb_to_recordset(${quote(JSON.stringify(rows))}::jsonb) as r(code text,subtotal numeric,grand_total numeric,discount_amount numeric,discount_name text,tax_amount numeric) where t.store_id=${quote(day.store_id)}::uuid and t.transaction_code=r.code and t.subtotal=r.subtotal and abs(t.grand_total-r.grand_total)<0.005 returning 1) select count(*) from updated;`});
   updated+=Number(result.stdout.trim());
  } catch(e) { failed++; console.error(`Discount backfill ${day.date}: ${redact(e.message)}`); }
  if((index+1)%10===0||index===dates.length-1)console.log(`Discount backfill: ${index+1}/${dates.length} store-dates; ${updated} matched receipts; ${failed} failed.`);
 }
 return {updated,failed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)backfillDiscounts().then(r=>{console.log(JSON.stringify(r));if(r.failed)process.exitCode=1;}).catch(e=>{console.error(redact(e.message));process.exitCode=1;});
