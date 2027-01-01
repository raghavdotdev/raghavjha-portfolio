import { afterEach,beforeEach,expect,it,vi } from "vitest";
const mocks=vi.hoisted(()=>({admin:vi.fn(),registered:vi.fn(),room:vi.fn(),source:vi.fn(),approval:vi.fn(),lookup:vi.fn(),prepare:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/api",()=>({
  fail:(status:number,error:string)=>Response.json({error},{status}),handler:(fn:unknown)=>fn,
  requireUser:async()=>({db:{rpc:mocks.admin,from:(table:string)=>({select:()=>({eq:()=>table==="room_addons"?{eq:()=>({maybeSingle:mocks.registered})}:{maybeSingle:table==="rooms"?mocks.room:mocks.source}})})}}),
}));
vi.mock("@/lib/addon-source-approval",()=>({addonSourceApproval:mocks.approval}));
vi.mock("@/lib/approved-addon-client",()=>({lookupApprovedStreams:mocks.lookup}));
vi.mock("@/lib/addon-playback",()=>({prepareAddonPlayback:mocks.prepare}));
import {POST} from "@/app/api/admin/addons/preview/route";
const room="00000000-0000-4000-8000-000000000001",source="00000000-0000-4000-8000-000000000002";
const entry={id:"owned",name:"Owned",manifestUrl:"https://addon.example.test/manifest.json",trustedOrigin:"https://addon.example.test",expectedAddonId:"owned.media"};
const req=(action="preview")=>new Request("https://example.test/api/admin/addons/preview",{method:"POST",body:JSON.stringify({room,source,addon:entry.id,action})});
beforeEach(()=>{
  vi.clearAllMocks();vi.stubEnv("APPROVED_STREMIO_ADDONS",JSON.stringify([entry]));
  mocks.admin.mockResolvedValue({data:true});
  mocks.room.mockResolvedValue({data:{id:room}});
  mocks.registered.mockResolvedValue({data:{addon_id:entry.id}});
  mocks.source.mockResolvedValue({data:{id:source,room_id:room,status:"ready",rights_confirmed:true}});
  mocks.approval.mockResolvedValue({identity:{type:"movie",imdbId:"tt1234567"},approval:{approvedUrls:new Set(["https://owned.test/a.mp4"])}});
  mocks.prepare.mockResolvedValue({kind:"direct",playback:"mp4"});
  mocks.lookup.mockResolvedValue([{kind:"direct",url:"https://owned.test/a.mp4",format:"mp4",metadata:{name:"Owned"}}]);
});
afterEach(()=>vi.unstubAllEnvs());
it("only returns match metadata and never the raw source URL",async()=>{
  const r=await POST(req());expect(r.status).toBe(200);expect(await r.json()).toEqual({sourceId:source,matches:[{kind:"direct",format:"mp4",metadata:{name:"Owned"}}]});
});
it("refuses nonadmins, unregistered add-ons and another room's sources without fetching",async()=>{
  mocks.admin.mockResolvedValueOnce({data:false});expect((await POST(req())).status).toBe(403);
  mocks.registered.mockResolvedValueOnce({data:null});expect((await POST(req())).status).toBe(404);
  mocks.source.mockResolvedValueOnce({data:{room_id:"other",status:"ready",rights_confirmed:true}});expect((await POST(req())).status).toBe(404);
  expect(mocks.lookup).not.toHaveBeenCalled();
});

it("explicit preparation rechecks the add-on and matches, without exposing a provider address",async()=>{
  const r=await POST(req("prepare"));expect(r.status).toBe(200);
  expect(await r.json()).toEqual({sourceId:source,prepared:{kind:"direct",playback:"mp4"}});
  expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({id:source}),expect.arrayContaining([expect.objectContaining({kind:"direct"})]));
  mocks.lookup.mockRejectedValueOnce(new Error("provider secret"));
  const failed=await POST(req("prepare"));expect(failed.status).toBe(502);expect(await failed.json()).toMatchObject({code:"provider_unavailable"});
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
});

it("previews the fixed add-on without environment configuration or registration, while enforcing room access", async () => {
  vi.stubEnv("APPROVED_STREMIO_ADDONS","");
  const request=()=>new Request("https://example.test/api/admin/addons/preview",{method:"POST",body:JSON.stringify({room,source,addon:"torrentio"})});
  expect((await POST(request())).status).toBe(200);
  expect(mocks.registered).not.toHaveBeenCalled();
  expect(mocks.lookup).toHaveBeenCalledTimes(1);
  mocks.room.mockResolvedValueOnce({data:null});
  expect((await POST(request())).status).toBe(404);
  expect(mocks.lookup).toHaveBeenCalledTimes(1);
});
