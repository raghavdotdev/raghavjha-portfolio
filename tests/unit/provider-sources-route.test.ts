import { beforeEach,expect,it,vi } from "vitest";
const mocks=vi.hoisted(()=>({room:vi.fn(),registered:vi.fn(),rows:vi.fn(),source:vi.fn(),admin:vi.fn(),grant:vi.fn(),discovery:vi.fn(),lookup:vi.fn(),prepare:vi.fn(),published:vi.fn(),metadata:vi.fn(),edition:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/api",()=>({
  fail:(status:number,error:string)=>Response.json({error},{status}),
  handler:(fn:(...args:unknown[])=>Promise<Response>)=>async(...args:unknown[])=>{try{return await fn(...args);}catch(e){if(e instanceof Response)return e;throw e;}},
  isUuid:(v:string)=>/^[a-f0-9-]{36}$/.test(v),
  requirePublishedEdition:mocks.published,
  requireUser:async()=>({user:{id:"member"},db:{rpc:mocks.admin,from:(table:string)=>{
    const query={
      select:()=>query,eq:()=>query,order:()=>query,or:()=>query,in:()=>query,is:()=>query,
      limit:mocks.rows,
      maybeSingle:table==="rooms"?mocks.room:mocks.source,
      then:(resolve:(value:unknown)=>unknown)=>mocks.registered().then(resolve),
    }; return query;
  }}}),
}));
vi.mock("@/lib/addon-authorization-policy",()=>({addonAuthorization:{providers:()=>[{id:"owned",name:"Owned",manifestUrl:"https://owned.test/manifest.json",trustedOrigin:"https://owned.test"}],source:mocks.grant}}));
vi.mock("@/lib/approved-addon-client",()=>({lookupApprovedStreamGroups:mocks.lookup,lookupProviderDiscovery:mocks.discovery}));
vi.mock("@/lib/addon-playback",()=>({prepareAddonPlayback:mocks.prepare}));
vi.mock("../../media/torrent/stream-editions.mjs",()=>({streamEdition:mocks.edition}));
vi.mock("@/lib/tmdb",()=>({detail:mocks.metadata}));
import { GET,POST } from "@/app/api/rooms/[id]/provider-sources/route";
const room="00000000-0000-4000-8000-000000000001",source="00000000-0000-4000-8000-000000000002";
const ctx={params:Promise.resolve({id:room})};
const endpoint="https://app.test/api/rooms/"+room+"/provider-sources";
const fields={type:"episode",tmdb:"42",season:"1",episode:"2"};
const req=(patch:object={})=>new Request(endpoint,{method:"POST",body:JSON.stringify({...fields,addon:"owned",sourceId:source,...patch})});
const row={id:source,room_id:room,tmdb_id:42,media_type:"tv",season_number:1,episode_number:2,status:"ready",rights_confirmed:true,provider:"direct",kind:"mp4",title:"Test",renditions:[]};
const stream={kind:"direct",format:"mp4",url:"https://media.test/a.mp4",metadata:{}};
beforeEach(()=>{
  vi.resetAllMocks();
  mocks.room.mockResolvedValue({data:{id:room,owner_id:"owner"}});
  mocks.registered.mockResolvedValue({data:[{addon_id:"owned"}]});
  mocks.rows.mockResolvedValue({data:[row]});
  mocks.source.mockResolvedValue({data:row});
  mocks.admin.mockResolvedValue({data:false});
  mocks.grant.mockResolvedValue({identity:{type:"series",imdbId:"tt1234567",season:1,episode:2},approval:{approvedUrls:new Set([stream.url])}});
  mocks.metadata.mockResolvedValue({tmdb_id:42,media_type:"tv",imdb_id:"tt1234567"});
  mocks.lookup.mockResolvedValue([[stream]]);
  mocks.discovery.mockResolvedValue({matches:[[stream]],unverified:[]});
  mocks.prepare.mockResolvedValue({kind:"direct",playback:"mp4"});
});
it("discovers a member's exact episode without starting playback or exposing a URL",async()=>{
  const r=await GET(new Request(endpoint+"?"+new URLSearchParams(fields)),ctx);
  expect(r.status).toBe(200);
  const data=await r.json();expect(data.choices).toMatchObject([{addon:"owned",sourceId:source}]);
  expect(JSON.stringify(data)).not.toContain(stream.url);
  expect(mocks.prepare).not.toHaveBeenCalled();
});
it("prepares the selected pair only after a fresh provider match",async()=>{
  const r=await POST(req(),ctx);
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({sourceId:source,prepared:{kind:"direct",playback:"mp4"}});
  expect(mocks.prepare).toHaveBeenCalledWith(row,[stream]);
  mocks.lookup.mockResolvedValueOnce([[]]);
  expect((await POST(req(),ctx)).status).toBe(409);
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
});
it("blocks cross-room, wrong episode, removed providers and mismatched IMDb before lookup",async()=>{
  mocks.source.mockResolvedValueOnce({data:{...row,room_id:"another-room"}});
  expect((await POST(req(),ctx)).status).toBe(404);
  expect((await POST(req({episode:"3"}),ctx)).status).toBe(404);
  mocks.registered.mockResolvedValueOnce({data:[]});
  expect((await POST(req(),ctx)).status).toBe(404);
  mocks.metadata.mockResolvedValueOnce({tmdb_id:42,media_type:"tv",imdb_id:"tt7654321"});
  expect((await POST(req(),ctx)).status).toBe(409);
  expect(mocks.lookup).not.toHaveBeenCalled();expect(mocks.prepare).not.toHaveBeenCalled();
});
it("denies non-members and does not let members materialize new licensed editions",async()=>{
  mocks.room.mockResolvedValueOnce({data:null});
  expect((await POST(req(),ctx)).status).toBe(404);
  expect((await POST(req({sourceId:undefined,editionId:"licensed-"+"a".repeat(64),rights:true}),ctx)).status).toBe(403);
  expect(mocks.lookup).not.toHaveBeenCalled();
});

it("materializes an independently published edition only after rights confirmation and fresh match",async()=>{
  const editionId="licensed-"+"a".repeat(64), hash="b".repeat(40);
  const edition={id:editionId,active:true,tmdb_id:42,media_type:"tv",season_number:1,episode_number:2,title:"Published",year:2020,license:"Owned",attribution:"Test"};
  mocks.room.mockResolvedValue({data:{id:room,owner_id:"member"}});
  mocks.admin.mockResolvedValueOnce({data:true}).mockResolvedValueOnce({data:source});
  mocks.edition.mockReturnValue({tmdbId:42,identity:{type:"series",imdbId:"tt1234567",season:1,episode:2}});
  mocks.source.mockResolvedValueOnce({data:edition}).mockResolvedValueOnce({data:{...row,provider:"reviewed_torrent",ref:editionId}});
  mocks.grant.mockResolvedValue({identity:{type:"series",imdbId:"tt1234567",season:1,episode:2},approval:{approvedUrls:new Set(),approvedTorrents:new Map([[hash,{catalogueId:editionId,fileIndex:2}]])}});
  const torrent={kind:"torrent",catalogueId:editionId,metadata:{}};
  mocks.lookup.mockResolvedValue([[torrent]]);
  mocks.prepare.mockResolvedValue({kind:"torrent",playback:"mp4"});
  const r=await POST(req({sourceId:undefined,editionId,rights:true}),ctx);
  expect(r.status).toBe(200);expect(await r.json()).toEqual({sourceId:source,prepared:{kind:"torrent",playback:"mp4"}});
  expect(mocks.admin).toHaveBeenCalledWith("add_reviewed_stream",{p_room:room,p_catalog:editionId,p_rights:true});
  expect(mocks.lookup).toHaveBeenCalledTimes(2);
  expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({id:source,ref:editionId}),[torrent]);
});

it("queries the selected episode even when the room has no registered sources; candidates cannot be played",async()=>{
  mocks.rows.mockResolvedValue({data:[]});
  mocks.discovery.mockResolvedValue({matches:[],unverified:[{kind:"torrent",format:"torrent"}]});
  const r=await GET(new Request(endpoint+"?"+new URLSearchParams(fields)),ctx);
  expect(r.status).toBe(200);
  const data=await r.json();
  expect(data.choices).toEqual([]);
  expect(data.unverified).toEqual([{kind:"torrent",format:"torrent",providerName:"Owned",addon:"owned"}]);
  expect(mocks.discovery).toHaveBeenCalledWith(expect.objectContaining({id:"owned"}),{type:"series",imdbId:"tt1234567",season:1,episode:2},[]);
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect((await POST(req({sourceId:undefined,candidateIndex:0}),ctx)).status).toBe(400);
  expect(mocks.prepare).not.toHaveBeenCalled();
});

it("rechecks the specific selected provider option and never silently falls back",async()=>{
  const other={...stream,url:"https://media.test/b.mp4"};
  mocks.grant.mockResolvedValue({identity:{type:"series",imdbId:"tt1234567",season:1,episode:2},approval:{approvedUrls:new Set([stream.url,other.url])}});
  mocks.discovery.mockResolvedValueOnce({matches:[[stream,other]],unverified:[]});
  const discovered=await (await GET(new Request(endpoint+"?"+new URLSearchParams(fields)),ctx)).json();
  expect(discovered.choices).toHaveLength(2);
  const choiceId=discovered.choices[1].choiceId;
  mocks.lookup.mockResolvedValueOnce([[other,stream]]);
  expect((await POST(req({choiceId}),ctx)).status).toBe(200);
  expect(mocks.prepare).toHaveBeenLastCalledWith(row,[other]);
  mocks.lookup.mockResolvedValueOnce([[stream]]);
  expect((await POST(req({choiceId}),ctx)).status).toBe(409);
  mocks.lookup.mockResolvedValueOnce([[stream,other]]);
  expect((await POST(req(),ctx)).status).toBe(409);
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
});
