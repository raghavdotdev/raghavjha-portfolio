import { describe,expect,it,vi } from "vitest";
import { activeRoomProviders, addonChoiceId, selectAddonMatch, discoverAddonChoices, discoverTitleAddonChoices, eligibleForDiscovery, recheckAddonChoice, type DiscoveryTarget } from "@/lib/addon-discovery";
import { lookupApprovedStreamGroups, lookupProviderDiscovery } from "@/lib/approved-addon-client";
import { readApprovedStreams } from "@/lib/stremio-protocol";
import type { AddonEntry } from "@/lib/addon-config";
import type { SourceRow } from "@/lib/providers";
vi.mock("server-only",()=>({}));
const provider:AddonEntry={id:"owned",name:"Owned library",manifestUrl:"https://provider.test/manifest.json",expectedAddonId:"owned",trustedOrigin:"https://provider.test"};
const builtin:AddonEntry={...provider,id:"built-in",builtIn:true};
const other:AddonEntry={...provider,id:"other",name:"Other provider"};
const url="https://media.test/owned.mp4", second="https://media.test/second.mp4";
const row={id:"source",room_id:"room",title:"Owned title",status:"ready",rights_confirmed:true,provider:"direct",kind:"mp4",ref:url,tmdb_id:42,media_type:"tv",season_number:1,episode_number:2,renditions:[]} as unknown as SourceRow;
const episode={namespace:"tmdb",type:"episode",seriesId:42,season:1,episode:2} as const;
const identity={type:"series",imdbId:"tt1234567",season:1,episode:2} as const;
const target:DiscoveryTarget={row,grant:{identity,approval:{approvedUrls:new Set([url])}}};
const another:DiscoveryTarget={row:{...row,id:"second",ref:second},grant:{identity,approval:{approvedUrls:new Set([second])}}};
const manifest={id:"owned",types:["series"],resources:["stream"]};
describe("title provider source discovery",()=>{
  it("uses only room-enabled providers and exact episode/room/readiness/rights",()=>{
    expect(activeRoomProviders([builtin,provider,other],["owned","missing"])).toEqual([builtin,provider]);
    expect(eligibleForDiscovery(row,episode,"room")).toBe(true);
    for (const invalid of [{...row,episode_number:3},{...row,room_id:"other"},{...row,status:"processing" as const},{...row,rights_confirmed:false}])
      expect(eligibleForDiscovery(invalid,episode,"room")).toBe(false);
  });
  it("fetches each provider identity once and does not combine independent approvals",async()=>{
    const request=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(Response.json({streams:[{url},{url:second},{url:"https://unknown.test/other.mp4"}]}));
    const result=await discoverAddonChoices([provider],[target,another],(p,i,grants)=>lookupApprovedStreamGroups(p,i,grants,request));
    expect(result.choices.map(c=>[c.addon,"sourceId" in c ? c.sourceId : null,c.matches])).toEqual([["owned","source",1],["owned","second",1]]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(String(request.mock.calls[1][0])).toBe("https://provider.test/stream/series/tt1234567:1:2.json");
    expect(JSON.stringify(result)).not.toContain("https://");
  });
  it("keeps other provider results when one is unavailable and rechecks the selected provider",async()=>{
    const lookup=vi.fn<typeof lookupApprovedStreamGroups>().mockRejectedValueOnce(new Error("secret")).mockResolvedValueOnce([[{kind:"direct",url,format:"mp4",metadata:{}}]]);
    const result=await discoverAddonChoices([other,provider],[target],lookup);
    expect(result.failedProviders).toEqual(["Other provider"]);
    expect(result.choices).toHaveLength(1);
    lookup.mockResolvedValueOnce([[]]);
    expect(await recheckAddonChoice(provider,target,lookup)).toEqual([]);
    expect(lookup).toHaveBeenLastCalledWith(provider,identity,[target.grant.approval]);
  });
  it("discovers a runtime published edition without exposing torrent descriptors or starting a worker",async()=>{
    const editionId="licensed-"+"a".repeat(64), hash="b".repeat(40);
    const edition:DiscoveryTarget={row:{...row,provider:"reviewed_torrent",ref:editionId},editionId,grant:{identity,approval:{approvedUrls:new Set(),approvedTorrents:new Map([[hash,{catalogueId:editionId,fileIndex:2}]])}}};
    const lookup=vi.fn<typeof lookupApprovedStreamGroups>().mockImplementation(async (_p,_i,grants)=>grants.map(g=>readApprovedStreams({streams:[{infoHash:hash,fileIdx:2},{infoHash:hash,fileIdx:1},{infoHash:"c".repeat(40)}]},g)));
    const result=await discoverAddonChoices([provider],[edition],lookup);
    expect(result.choices).toMatchObject([{editionId,kind:"torrent",matches:1}]);
    expect(JSON.stringify(result)).not.toContain(hash);
    expect(result.choices[0]).not.toHaveProperty("sourceId");
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});

it("queries title providers without grants and returns metadata only, never playback descriptors",async()=>{
  const hash="b".repeat(40);
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(Response.json({streams:[
    {infoHash:hash,fileIdx:2,name:"untrusted "+hash,behaviorHints:{videoSize:1234}},
    {url,description:"untrusted "+url},
    {url:"http://127.0.0.1/a.mp4"},
    {infoHash:hash,fileIdx:2},
    {url:"https://blocked.test/a.mp4",behaviorHints:{proxyHeaders:{}}}
  ]}));
  const result=await discoverTitleAddonChoices([provider],identity,[],(p,i,g)=>lookupProviderDiscovery(p,i,g,request));
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.choices).toEqual([]);
  expect(result.unverified).toMatchObject([{kind:"torrent",format:"torrent",videoSize:1234},{kind:"direct",format:"mp4"}]);
  expect(JSON.stringify(result)).not.toContain(hash);
  expect(JSON.stringify(result)).not.toContain(url);
});
it("uses the same response for authorized choices and remaining metadata-only candidates",async()=>{
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(Response.json({streams:[{url},{url:second}]}));
  const result=await discoverTitleAddonChoices([provider],identity,[target],(p,i,g)=>lookupProviderDiscovery(p,i,g,request));
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.choices).toMatchObject([{sourceId:"source"}]);
  expect(result.unverified).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain(second);
});

it("offers separate eligible renditions and binds selection to the exact current descriptor",async()=>{
  const both:DiscoveryTarget={...target,row:{...row,provider:"managed",renditions:[{height:360,kbps:500,ref:url},{height:720,kbps:1500,ref:second}]},grant:{identity,approval:{approvedUrls:new Set([url,second])}}};
  const a={kind:"direct",url,format:"mp4",metadata:{}} as const,b={kind:"direct",url:second,format:"mp4",metadata:{videoSize:1000}} as const;
  const result=await discoverTitleAddonChoices([provider],identity,[both],async()=>({matches:[[a,b]],unverified:[]}));
  expect(result.choices).toHaveLength(2);
  expect(result.choices.map(c=>c.qualities)).toEqual([[360],[720]]);
  expect(result.choices[0].choiceId).not.toBe(result.choices[1].choiceId);
  expect(selectAddonMatch(provider,both,[b,a],result.choices[0].choiceId)).toEqual(a);
  expect(selectAddonMatch(provider,both,[b],result.choices[0].choiceId)).toBeUndefined();
  expect(selectAddonMatch(provider,both,[a,b])).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain(url);
});
it("preserves an edition selection across materialization without accepting a changed file",()=>{
  const editionId="licensed-"+"a".repeat(64);
  const edition:DiscoveryTarget={row:{...row,ref:editionId,provider:"reviewed_torrent",id:editionId},editionId,grant:{identity,approval:{approvedUrls:new Set()}}};
  const created:DiscoveryTarget={...edition,row:{...edition.row,id:"new-room-source"},editionId:undefined};
  const stream={kind:"torrent",catalogueId:editionId,declaredFileIndex:2,metadata:{}} as const;
  expect(addonChoiceId(provider,edition,stream)).toBe(addonChoiceId(provider,created,stream));
  expect(selectAddonMatch(provider,created,[{...stream,declaredFileIndex:3}],addonChoiceId(provider,edition,stream))).toBeUndefined();
});
