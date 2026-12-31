import { afterEach, expect, it, vi } from "vitest";
import { season, episode } from "@/lib/tmdb";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
it("keeps episode identity separate and maps only a valid external IMDb ID", async () => {
  const row = {id:95,season_number:2,episode_number:3,name:"Episode three",runtime:22};
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({episodes:[row,{...row,season_number:1}]}))
    .mockResolvedValueOnce(Response.json({...row,external_ids:{imdb_id:"tt1234567"}}));
  vi.stubGlobal("fetch",request);
  expect((await season(42,2)).episodes).toEqual([expect.objectContaining({id:95,season:2,number:3,imdbId:null})]);
  expect(await episode(42,2,3)).toMatchObject({id:95,imdbId:"tt1234567"});
  expect(String(request.mock.calls[1][0])).toContain("/tv/42/season/2/episode/3?append_to_response=external_ids");
  request.mockResolvedValueOnce(Response.json({...row,episode_number:4}));
  await expect(episode(42,2,3)).rejects.toThrow("different episode");
});
