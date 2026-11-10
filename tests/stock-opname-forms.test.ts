import {describe,it,expect} from "vitest";
import {parseStockForm,parseFormEntry,originalStockSections,ORIGINAL_STOCK_FORM_ID,type StockForm,type StockFormInput} from "@/lib/stock-opname/forms";
const definition=():StockFormInput=>({name:"Beef check",active:true,sections:[{id:"beef",name:"Beef stock",note:"Count all beef",fields:[{id:"sealed",name:"Sealed beef",type:"quantity",uom:"Pack",note:"",required:true,itemId:"BEEF",baseId:null},{id:"restock",name:"Need more?",type:"boolean",uom:null,note:"",required:false,itemId:null,baseId:null}]}]});
const form=():StockForm=>({...parseStockForm(definition()),id:ORIGINAL_STOCK_FORM_ID,revision:2,updatedAt:"2026-11-04T00:00:00Z"});
const entry=()=>({id:"00000000-0000-4000-8000-000000000001",storeId:"00000000-0000-4000-8000-000000000002",formId:ORIGINAL_STOCK_FORM_ID,revision:2,countedBy:"Andi Salsa",answers:{sealed:0,restock:false}});
describe("Configurable stock opname definitions",()=>{
  it("keeps the original form's 40 stable keys for history and migration",()=>{const sections=originalStockSections();expect(sections.map(s=>s.fields.length)).toEqual([6,22,12]);expect(new Set(sections.flatMap(s=>s.fields.map(f=>f.id))).size).toBe(40);});
  it("allows inactive drafts but requires questions in every active section",()=>{const input=definition();input.sections[0].fields=[];expect(()=>parseStockForm(input)).toThrow();expect(parseStockForm({...input,active:false}).sections[0].fields).toEqual([]);});
  it("allows the same catalogue item in different distinct state questions",()=>{const input=definition();input.sections[0].fields.push({...input.sections[0].fields[0],id:"opened",name:"Opened beef",uom:"g"});expect(parseStockForm(input).sections[0].fields).toHaveLength(3);});
  it("rejects reused section and question IDs instead of overwriting answers",()=>{const input=definition();input.sections.push({...input.sections[0],id:"another"});expect(()=>parseStockForm(input)).toThrow("Pertanyaan");input.sections[1].fields=[];input.sections[1].id="beef";expect(()=>parseStockForm({...input,active:false})).toThrow("bagian");});
  it("requires a unit for numeric answers and only one catalogue reference",()=>{const input=definition();input.sections[0].fields[0].uom=" ";expect(()=>parseStockForm(input)).toThrow("Satuan");input.sections[0].fields[0].uom="Pack";input.sections[0].fields[0].baseId="BASE" as never;expect(()=>parseStockForm(input)).toThrow("satu referensi");});
  it.each(["text",null,0])("rejects unsupported answer type %s",type=>{const input=definition();expect(()=>parseStockForm({...input,sections:[{...input.sections[0],fields:[{...input.sections[0].fields[0],type}]}]})).toThrow();});
  it("limits form size",()=>{const input=definition();input.sections[0].fields=Array.from({length:201},(_,i)=>({...input.sections[0].fields[0],id:`q${i}`}));expect(()=>parseStockForm(input)).toThrow();});
});
describe("Dynamic employee answers",()=>{
  it("preserves zero and Tidak, while stripping spoofed metadata",()=>{const input=entry();const result=parseFormEntry({...input,countedAt:"1999-01-01",submittedBy:"owner",lines:[{quantity:999}],formName:"spoofed"},form());expect(result).toEqual(input);});
  it("accepts unanswered optional fields without converting them to zero or Tidak",()=>{expect(parseFormEntry({...entry(),answers:{sealed:2,restock:null}},form()).answers.restock).toBeNull();expect(parseFormEntry({...entry(),answers:{sealed:2}},form()).answers).not.toHaveProperty("restock");});
  it.each([null,true,"2",-1,Infinity,1e13])("rejects invalid required quantity %s",value=>{expect(()=>parseFormEntry({...entry(),answers:{sealed:value}},form())).toThrow();});
  it("rejects numbers as boolean answers",()=>{expect(()=>parseFormEntry({...entry(),answers:{sealed:2,restock:0}},form())).toThrow();});
  it("rejects extra questions and mismatched form revisions",()=>{expect(()=>parseFormEntry({...entry(),answers:{sealed:2,extra:1}},form())).toThrow("Pertanyaan");expect(()=>parseFormEntry({...entry(),revision:1},form())).toThrow("berubah");});
  it("rejects missing form identity and a completely empty submission",()=>{expect(()=>parseFormEntry({...entry(),formId:undefined})).toThrow();expect(()=>parseFormEntry({...entry(),answers:{}})).toThrow();expect(()=>parseFormEntry({...entry(),answers:{sealed:null,restock:null}})).toThrow();});
});
