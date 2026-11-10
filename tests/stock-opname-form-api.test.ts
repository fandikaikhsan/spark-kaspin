import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {createSessionToken} from "@/lib/auth/session";
import {ItemError} from "@/lib/items/model";
const mocks=vi.hoisted(()=>({cookie:undefined as string|undefined,list:vi.fn(),get:vi.fn(),save:vi.fn(),remove:vi.fn()}));
vi.mock("next/headers",()=>({cookies:async()=>({get:()=>mocks.cookie?{value:mocks.cookie}:undefined})}));
vi.mock("@/lib/stock-opname/form-service",()=>({listStockForms:mocks.list,getStockForm:mocks.get,saveStockForm:mocks.save,deleteStockForm:mocks.remove}));
import {GET,POST} from "@/app/api/stock-opname/forms/route";
import {GET as getOne,PUT,PATCH,DELETE} from "@/app/api/stock-opname/forms/[id]/route";
import {GET as activeForms} from "@/app/api/staff/stock-opname/forms/route";
const id="00000000-0000-4000-8000-000000000040",context={params:Promise.resolve({id})};
const form={id,name:"Beef",active:false,revision:1,updatedAt:"2026-11-04T00:00:00Z",sections:[{id:"beef",name:"Beef",note:"",fields:[{id:"q",name:"Beef",type:"quantity",uom:"g",note:"",required:true,itemId:null,baseId:null}]}]};
const request=(method:string,body:unknown)=>new Request("https://dashboard.example/api/stock-opname/forms",{method,body:JSON.stringify(body)});
const secret=process.env.AUTH_SESSION_SECRET;
beforeEach(()=>{vi.resetAllMocks();process.env.AUTH_SESSION_SECRET="stock-form-secret";mocks.cookie=undefined;mocks.list.mockResolvedValue([]);mocks.get.mockResolvedValue(form);mocks.save.mockResolvedValue(form);mocks.remove.mockResolvedValue(undefined);});
afterEach(()=>{if(secret===undefined)delete process.env.AUTH_SESSION_SECRET;else process.env.AUTH_SESSION_SECRET=secret;});
describe("Manager form CRUD permissions",()=>{
  it.each([undefined,"employee","viewer"])("does not allow %s to read or mutate forms",async role=>{
    if(role)mocks.cookie=await createSessionToken({userId:"x",username:"x",role:role as "admin"});
    for(const response of [await GET(),await POST(request("POST",{name:"Beef"})),await getOne(request("GET",undefined),context),await PUT(request("PUT",form),context),await PATCH(request("PATCH",{revision:1,active:true}),context),await DELETE(request("DELETE",{revision:1}),context)])expect(response.status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();expect(mocks.remove).not.toHaveBeenCalled();
  });
  it.each(["admin","super_admin"] as const)("allows %s to create an inactive form and manage status independently",async role=>{
    mocks.cookie=await createSessionToken({userId:"manager",username:"manager",role});
    expect((await POST(request("POST",{name:"Beef",active:true}))).status).toBe(201);
    expect(mocks.save.mock.calls[0][2]).toMatchObject({name:"Beef",active:false});
    expect((await PATCH(request("PATCH",{revision:1,active:true}),context)).status).toBe(200);
    expect(mocks.save).toHaveBeenLastCalledWith(id,1,{...form,active:true});
    expect(mocks.remove).not.toHaveBeenCalled();
    expect((await PUT(request("PUT",form),context)).status).toBe(200);
    expect((await DELETE(request("DELETE",{revision:1}),context)).status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith(id,1);
  });
  it("requires the editor revision, rejects bad forms, and exposes stale-save conflicts",async()=>{
    mocks.cookie=await createSessionToken({userId:"manager",username:"manager",role:"admin"});
    expect((await PUT(request("PUT",{...form,revision:undefined}),context)).status).toBe(400);
    expect((await PUT(request("PUT",{...form,sections:[]}),context)).status).toBe(400);
    expect((await PATCH(request("PATCH",{revision:1,active:"yes"}),context)).status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
    mocks.save.mockRejectedValue(new ItemError("Changed",409));expect((await PUT(request("PUT",form),context)).status).toBe(409);
  });
});
describe("Public active-form picker",()=>{
  it("requests only active definitions with no caching",async()=>{mocks.list.mockResolvedValue([form]);const response=await activeForms();expect(response.status).toBe(200);expect(mocks.list).toHaveBeenCalledWith(true);expect(response.headers.get("Cache-Control")).toBe("no-store");});
  it("hides database diagnostics",async()=>{mocks.list.mockRejectedValue(new Error("private database details"));const response=await activeForms();expect(response.status).toBe(503);expect(JSON.stringify(await response.json())).not.toContain("private");});
});
