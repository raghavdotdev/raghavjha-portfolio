import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { prepareAddonPlayback } from "@/lib/addon-playback";
import { readApprovedStreams } from "@/lib/stremio-protocol";
import type { SourceRow } from "@/lib/providers";
vi.mock("server-only",()=>({}));
const row={id:"source",room_id:"room",status:"ready",rights_confirmed:true,provider:"reviewed_torrent",kind:"mp4",ref:"sintel",renditions:[],subtitles:[],provider_config:null} as unknown as SourceRow;
const secret="test-only-".repeat(4);
const mode=(body:object)=>{const s=JSON.stringify(body);return new Response(s,{headers:{"Content-Type":"application/json","Content-Length":String(s.length)}});};
beforeEach(()=>{vi.stubEnv("AFTERHOURS_PROGRESSIVE_ENABLED","1");vi.stubEnv("AFTERHOURS_STREAM_PORT","8788");vi.stubEnv("AFTERHOURS_STREAM_SECRET",secret);vi.stubEnv("AFTERHOURS_LIVE_TRANSCODE","1");vi.stubEnv("VERCEL","");});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it("checks a declared index against independently selected file and warms only the pinned session",async()=>{
  const hash="08ada5a7a6183aae1e09d831df6748d566095a10";
  const streams=readApprovedStreams({streams:[{infoHash:hash,fileIdx:2},{infoHash:"b".repeat(40),fileIdx:0}]},{approvedUrls:new Set(),approvedTorrents:new Map([[hash,{catalogueId:"sintel",verifyDeclaredIndex:true}]])});
  expect(streams).toHaveLength(1);
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(mode({mode:"hls",timeline:"seekable",fileIndex:2})).mockResolvedValueOnce(mode({mode:"mp4",fileIndex:0}));
  vi.stubGlobal("fetch",request);
  expect(await prepareAddonPlayback(row,streams)).toEqual({kind:"torrent",playback:"hls",timeline:"seekable"});
  expect(request).toHaveBeenCalledWith("http://127.0.0.1:8788/playback/sintel",expect.objectContaining({headers:{Authorization:"Bearer "+secret}}));
  expect(JSON.stringify(request.mock.calls)).not.toContain(hash);
  await expect(prepareAddonPlayback(row,streams)).rejects.toMatchObject({code:"file_mismatch",status:409});
});
it("never opens a worker for unauthorized, absent or wrong-catalogue matches",async()=>{
  const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
  await expect(prepareAddonPlayback(row,[])).rejects.toMatchObject({code:"no_match"});
  await expect(prepareAddonPlayback(row,[{kind:"torrent",catalogueId:"tears-of-steel",metadata:{}}])).rejects.toMatchObject({code:"no_match"});
  await expect(prepareAddonPlayback({...row,rights_confirmed:false},[])).rejects.toMatchObject({code:"source_unavailable"});
  expect(fetcher).not.toHaveBeenCalled();
});
it("uses only an existing authorized direct rendition; no arbitrary server-side URL request",async()=>{
  const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
  const direct={...row,provider:"managed" as const,ref:"https://owned.test/high.mp4",renditions:[{height:240,kbps:300,ref:"https://owned.test/low.mp4"},{height:720,kbps:1800,ref:"https://owned.test/high.mp4"}]};
  expect(await prepareAddonPlayback(direct,[{kind:"direct",format:"mp4",url:"https://owned.test/low.mp4",metadata:{}}])).toEqual({kind:"direct",playback:"mp4",variantIndex:0});
  await expect(prepareAddonPlayback(direct,[{kind:"direct",format:"mp4",url:"https://other.test/a.mp4",metadata:{}}])).rejects.toMatchObject({code:"no_match"});
  expect(fetcher).not.toHaveBeenCalled();
});
