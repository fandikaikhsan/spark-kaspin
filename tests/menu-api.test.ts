import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
import {createSessionToken} from "@/lib/auth/session";
import {ItemError} from "@/lib/items/model";
const mocks=vi.hoisted(()=>({cookie:undefined as string|undefined,load:vi.fn(),save:vi.fn(),remove:vi.fn(),archive:vi.fn()}));
vi.mock("next/headers",()=>({cookies:async()=>({get:()=>mocks.cookie?{value:mocks.cookie}:undefined})}));
vi.mock("@/lib/menu/service",()=>({loadMenuCatalog:mocks.load,saveMenu:mocks.save,deleteMenu:mocks.remove,setMenuActive:mocks.archive}));
import {GET,POST} from "@/app/api/menu/route";
import {PATCH,DELETE} from "@/app/api/menu/[id]/route";
const secret=process.env.AUTH_SESSION_SECRET;
const input={name:"Menu",type:"menu",parentMenuId:null,categoryId:null,productId:"P",quantity:1,uom:"porsi",sellingPrice:20000,notes:"",productUpdatedAt:"2026-12-04T00:00:00Z",offerings:[]};
const request=(method:string,body?:unknown)=>new Request("http://localhost/api/menu",{method,...(body?{body:JSON.stringify(body)}:{})});
const context={params:Promise.resolve({id:"MENU"})};
beforeEach(()=>{vi.resetAllMocks();mocks.cookie=undefined;process.env.AUTH_SESSION_SECRET="menu-api-test";mocks.load.mockResolvedValue({menus:[],items:[],products:[],stores:[],categories:[]});mocks.save.mockResolvedValue("MENU");});
afterEach(()=>{if(secret===undefined)delete process.env.AUTH_SESSION_SECRET;else process.env.AUTH_SESSION_SECRET=secret;});
describe("Menu manager/owner API",()=>{
 it.each([undefined,"employee","staff","viewer"])("rejects %s without touching data",async(role)=>{
  if(role)mocks.cookie=await createSessionToken({userId:"employee",username:"employee",role:role as "admin"});
  expect((await GET()).status).toBe(401);expect((await POST(request("POST",input))).status).toBe(401);expect((await PATCH(request("PATCH",input),context)).status).toBe(401);expect((await DELETE(request("DELETE"),context)).status).toBe(401);expect(mocks.save).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
 });
 it.each(["admin","super_admin"] as const)("allows global CRUD and archive for %s",async(role)=>{
  mocks.cookie=await createSessionToken({userId:"manager",username:"manager",role});
  expect((await GET()).status).toBe(200);expect((await POST(request("POST",input))).status).toBe(201);expect((await PATCH(request("PATCH",input),context)).status).toBe(200);expect((await DELETE(request("DELETE"),context)).status).toBe(204);
  expect((await PATCH(request("PATCH",{action:"archive"}),context)).status).toBe(200);expect(mocks.archive).toHaveBeenLastCalledWith("MENU",false);
  expect((await PATCH(request("PATCH",{action:"restore"}),context)).status).toBe(200);expect(mocks.archive).toHaveBeenLastCalledWith("MENU",true);
 });
 it("validates inputs and preserves conflicts and stale-save errors",async()=>{
  mocks.cookie=await createSessionToken({userId:"manager",username:"manager",role:"admin"});
  expect((await POST(request("POST",{...input,quantity:0}))).status).toBe(400);expect((await PATCH(request("PATCH",{action:"invalid"}),context)).status).toBe(400);expect((await DELETE(request("DELETE"),{params:Promise.resolve({id:"bad/id"})})).status).toBe(400);expect(mocks.save).not.toHaveBeenCalled();
  mocks.save.mockRejectedValueOnce(new ItemError("Code already linked",409));expect((await POST(request("POST",input))).status).toBe(409);
 });
});
