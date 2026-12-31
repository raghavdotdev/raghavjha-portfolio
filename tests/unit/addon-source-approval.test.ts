import { expect,it,vi } from "vitest";
import { addonSourceApproval } from "@/lib/addon-source-approval";
import type { SourceRow } from "@/lib/providers";
vi.mock("server-only",()=>({}));
vi.mock("@/lib/tmdb",()=>({detail:vi.fn(async(type,id)=>({tmdb_id:id,media_type:type,imdb_id:"tt1234567"}))}));
const row={id:"source",room_id:"room",status:"ready",rights_confirmed:true,provider:"direct",kind:"mp4",tmdb_id:42,media_type:"tv",season_number:0,episode_number:2,ref:"https://owned.example/video.mp4",renditions:[],provider_config:null} as unknown as SourceRow;
it("binds an exact existing episode and URL to the series identifier",async()=>{
  const r=await addonSourceApproval(row);
  expect(r?.identity).toEqual({type:"series",imdbId:"tt1234567",season:0,episode:2});
  expect(r?.approval.approvedUrls).toEqual(new Set([row.ref]));
  expect(await addonSourceApproval({...row,episode_number:null})).toBeNull();
  expect(await addonSourceApproval({...row,rights_confirmed:false})).toBeNull();
  expect(await addonSourceApproval({...row,provider:"storage"})).toBeNull();
});
it("binds reviewed torrent rows to the worker's fixed catalogue",async()=>{
  const r=await addonSourceApproval({...row,provider:"reviewed_torrent",ref:"sintel",tmdb_id:null,media_type:null,season_number:null,episode_number:null});
  expect(r?.identity).toEqual({type:"movie",imdbId:"tt1727587"});
  expect(Array.from(r!.approval.approvedTorrents!.values())).toEqual([{catalogueId:"sintel",verifyDeclaredIndex:true}]);
  expect(await addonSourceApproval({...row,provider:"reviewed_torrent",ref:"not-reviewed"})).toBeNull();
});
