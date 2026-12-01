import { describe, expect, it } from "vitest";
import { schedulePaint, sessionTimes, shiftCaption, addDays, allocation, clippedMinutes, fillToTarget, fragments, mondayOf, moveShift, plannerDirty, shiftRange, validMonday, validPlacement, type PlanShift } from "@/lib/staffing/schedule";
import type { Staff } from "@/lib/staffing/model";
const week = "2026-11-09"; const zone = "Asia/Jakarta";
const staff: Staff[] = [{id:"alice",code:"A",full_name:"Alice",home_store_id:"store",active:true,telegram_linked:false},{id:"bob",code:"B",full_name:"Bob",home_store_id:"store",active:true,telegram_linked:false}];
function shift(id: string, start: number, end: number, staffId="alice"): PlanShift { return moveShift({id,staff_id:staffId,store_id:"store",label:"Shift",starts_at:"",ends_at:"",locked:false,editable:true,full_name:staffId,persisted:false},start,end,week,zone); }
function random() { let n=12345; return () => { n=(n*16807)%2147483647; return n/2147483647; }; }
const options={targetMinutes:2400,duration:480,startMinute:480,days:[0,1,2,3,4,5]};

describe("weekly timetable planning",()=>{
  it("uses Monday boundaries and store timezone instead of host timezone",()=>{
    expect(mondayOf("2026-11-15")).toBe(week);expect(addDays("2026-12-28",7)).toBe("2027-01-04");
    expect(validMonday(week)).toBe(true);expect(validMonday("2026-11-10")).toBe(false);expect(validMonday("2026-02-30")).toBe(false);
    expect(shift("a",0,480).starts_at).toBe("2026-11-08T17:00:00.000Z");
  });
  it("splits overnight cards and counts only hours inside the selected week",()=>{
    const night=shift("night",6*1440+1320,7*1440+360);
    const carry=shift("carry",-120,360);
    expect(clippedMinutes(night,week,zone)).toBe(120);expect(clippedMinutes(carry,week,zone)).toBe(360);
    const mid=shift("mid",1320,1800);const p=fragments([mid],week,zone);
    expect(p).toHaveLength(2);expect(p[0]).toMatchObject({day:0,start:1320,end:1440,continues:true});expect(p[1]).toMatchObject({day:1,start:0,end:360,continued:true});
    expect(allocation("alice",[mid],week,zone)).toEqual({minutes:480,days:[0,1]});
  });
  it("lays overlapping people in separate lanes without treating them as staff conflicts",()=>{
    const a=shift("a",480,960);const b=shift("b",600,1080,"bob");const c=shift("c",1080,1200);
    const rows=fragments([a,b,c],week,zone);expect(rows.find(s=>s.shift.id==="a")?.lanes).toBe(2);expect(rows.find(s=>s.shift.id==="b")?.lane).toBe(1);expect(rows.find(s=>s.shift.id==="c")?.lanes).toBe(1);
    expect(validPlacement(a,[b],[],week,zone)).toBeNull();
  });
  it("rejects same-person overlaps, including availability in another store",()=>{
    const existing=shift("a",480,960);expect(validPlacement(shift("b",900,1100),[existing],[],week,zone)).toMatch(/penugasan/);
    expect(validPlacement(shift("b",900,1100),[],[existing],week,zone)).toMatch(/penugasan/);
    expect(validPlacement(shift("b",960,1200),[existing],[],week,zone)).toBeNull();
    expect(validPlacement(shift("b",-30,60),[],[],week,zone)).not.toBeNull();
    expect(validPlacement(shift("b",0,1500),[],[],week,zone)).not.toBeNull();
  });
  it("fills each person's remaining weekly target and leaves the input draft untouched",()=>{
    const original=[shift("existing",480,960)];const copy=JSON.stringify(original);
    const result=fillToTarget(original,[],staff,"store",week,zone,options,random());
    expect(result).toHaveLength(10);expect(allocation("alice",result,week,zone).minutes).toBe(2400);expect(allocation("bob",result,week,zone).minutes).toBe(2400);
    expect(JSON.stringify(original)).toBe(copy);expect(result[0]).toBe(original[0]);
    for(const row of result)expect(validPlacement(row,result,[],week,zone)).toBeNull();
  });
  it("accounts for another store's assignments and uses a partial final shift",()=>{
    const other=shift("other",480,960);const result=fillToTarget([], [other], [staff[0]],"store",week,zone,{...options,targetMinutes:2490},random());
    expect(allocation("alice",[...result,other],week,zone).minutes).toBe(2490);expect(result).toHaveLength(5);
    expect(result.some(row=>{const[a,b]=shiftRange(row,week,zone);return b-a===90;})).toBe(true);
    expect(result.some(row=>allocation("alice",[row],week,zone).days.includes(0))).toBe(false);
  });
  it("can fill consecutive overnight shifts without mistaking their continuation for another start",()=>{
    const result=fillToTarget([],[],[staff[0]],"store",week,zone,{...options,startMinute:1320},random());
    expect(result).toHaveLength(5);expect(allocation("alice",result,week,zone).minutes).toBe(2400);
    for(const row of result)expect(validPlacement(row,result,[],week,zone)).toBeNull();
  });
  it("does not overwrite existing cards or claim to fill an impossible target",()=>{
    const result=fillToTarget([],[],[staff[0]],"store",week,zone,{...options,targetMinutes:3000,days:[0,1]},random());
    expect(allocation("alice",result,week,zone).minutes).toBe(960);expect(result).toHaveLength(2);
    expect(fillToTarget(result,[],[staff[0]],"store",week,zone,{...options,days:[]},random())).toBe(result);
  });
  it("treats a pure ordering change as clean and tracks moves/deletions as dirty",()=>{
    const a=shift("a",480,960),b=shift("b",1920,2400);expect(plannerDirty([b,a],[a,b])).toBe(false);
    expect(plannerDirty([a],[a,b])).toBe(true);expect(plannerDirty([moveShift(a,510,990,week,zone),b],[a,b])).toBe(true);
  });
});

describe("schedule sessions and roles", () => {
 it("uses the branch timezone for S4 overnight and keeps its color on both dates", () => {
  const times = sessionTimes(week, { code: "S4", starts_at: "18:00", ends_at: "02:00" }, "Asia/Makassar");
  expect(times).toEqual({ starts_at: "2026-11-09T10:00:00.000Z", ends_at: "2026-11-09T18:00:00.000Z" });
  expect(schedulePaint(1080, 1440, "S4")).toEqual(schedulePaint(0, 120, "S4"));
  expect(["S1", "S2", "S3", "S4", "S5"].map(s => schedulePaint(0, 60, s).fill)).toEqual(["#ffe45c", "#65cfe3", "#ffad59", "#8d5cf4", "#183f70"]);
 });
 it("keeps a session when moved to another day and clears it for custom hours", () => {
  const s = { ...shift("a", 1080, 1560), session_code: "S4", session_start: "18:00", session_end: "02:00", role_ids: ["cs", "lp"], role_names: ["Cs", "Lp"] };
  expect(moveShift(s, 2520, 3000, week, zone).session_code).toBe("S4");
  expect(moveShift(s, 1080, 1590, week, zone).session_code).toBeNull();
  expect(moveShift(s, 1080, 1590, week, zone).role_ids).toEqual(["cs", "lp"]);
  expect(shiftCaption(s)).toBe("S4 · Cs · Lp");
 });
 it("tracks metadata-only edits as dirty and treats role order as irrelevant", () => {
  const s = shift("a", 480, 960);
  expect(plannerDirty([{ ...s, role_ids: ["cs"] }], [s])).toBe(true);
  expect(plannerDirty([{ ...s, session_code: "S2" }], [s])).toBe(true);
  expect(plannerDirty([{ ...s, role_ids: ["cs", "lp"] }], [{ ...s, role_ids: ["lp", "cs"] }])).toBe(false);
 });
});


describe("store-specific session matching", () => {
 it("recognizes exact hours without metadata and retains the same color across midnight", async () => {
  const { shiftSessionColor, matchingSession } = await import("@/lib/staffing/schedule");
  const s = shift("custom", 1080, 1560), sessions = [{code:"S4",starts_at:"18:00",ends_at:"02:00",color:"#123456"}];
  expect(matchingSession(s, zone, sessions)?.code).toBe("S4");
  expect(shiftSessionColor(s, zone, sessions)).toEqual({color:"#123456",ink:"#ffffff"});
  expect(fragments([s],week,zone).map(p=>shiftSessionColor(p.shift,zone,sessions).color)).toEqual(["#123456","#123456"]);
  expect(matchingSession(moveShift(s,1110,1590,week,zone),zone,sessions)).toBeUndefined();
  expect(matchingSession({...s,session_code:"S1"},zone,sessions)?.code).toBe("S4");
  expect(matchingSession({...s,ends_at:new Date(Date.parse(s.ends_at)+86400000).toISOString()},zone,sessions)).toBeUndefined();
 });
 it("uses independent store palettes and readable text on light colors", async () => {
  const { shiftSessionColor } = await import("@/lib/staffing/schedule");
  const s=shift("day",360,840);
  expect(shiftSessionColor(s,zone,[{code:"S1",starts_at:"06:00",ends_at:"14:00",color:"#ffffff"}])).toEqual({color:"#ffffff",ink:"#172c39"});
  expect(shiftSessionColor(s,zone).color).toBe("#ffe45c");
 });
 it("expands generation candidates only within the roster authorized by the server", async () => {
  const { schedulingRoster }=await import("@/lib/staffing/schedule");
  const people=[{...staff[0],home_store_id:"A"},{...staff[1],home_store_id:"B"},{...staff[0],id:"inactive",home_store_id:"B",active:false}];
  expect(schedulingRoster(people,"A",false).map(s=>s.id)).toEqual([staff[0].id]);
  expect(schedulingRoster(people,"A",true).map(s=>s.id)).toEqual([staff[0].id,staff[1].id]);
 });
});
