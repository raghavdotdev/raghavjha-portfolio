import { describe, expect, it } from "vitest";
import { readApprovedMovieStreams, supportsMovieStreams } from "@/lib/stremio-protocol";

const movie = { id: "film-1", title: "Owned film" };
const mp4 = "https://media.example.test/owned.mp4";
const hls = "https://media.example.test/owned.m3u8";
const approved = new Set([mp4, hls]);

describe("offline add-on protocol subset", () => {
  it("recognizes movie stream resources in manifests", () => {
    expect(supportsMovieStreams({ id: "example", types: ["movie"], resources: ["stream"] })).toBe(true);
    expect(supportsMovieStreams({ id: "example", types: ["movie"], resources: [{ name: "stream", types: ["movie"] }] })).toBe(true);
    expect(supportsMovieStreams({ id: "example", types: ["movie"], resources: [{ name: "stream", types: ["series"] }] })).toBe(false);
    expect(supportsMovieStreams(null)).toBe(false);
  });

  it("returns only exact approved direct video URLs, without duplicates", () => {
    const sources = readApprovedMovieStreams({ streams: [
      { url: mp4 }, { url: hls }, { url: mp4 },
      { url: "https://media.example.test/unapproved.mp4" },
      { url: mp4, infoHash: "abc" }, { infoHash: "abc" },
      { url: hls, behaviorHints: { proxyHeaders: {} } },
    ] }, approved, movie);
    expect(sources.map(({ url, type }) => ({ url, type }))).toEqual([
      { url: mp4, type: "mp4" }, { url: hls, type: "hls" },
    ]);
  });

  it("rejects malformed responses, non-HTTPS links, credentials and magnets even if listed", () => {
    const urls = ["http://media.example.test/a.mp4", "https://u:p@media.example.test/a.mp4",
      "magnet:?xt=example", "https://media.example.test/a.mkv", "not a URL"];
    expect(readApprovedMovieStreams({ streams: urls.map(url => ({ url })) }, new Set(urls), movie)).toEqual([]);
    expect(readApprovedMovieStreams({ streams: null }, approved, movie)).toEqual([]);
    expect(readApprovedMovieStreams({ streams: [{ url: mp4 }] }, new Set(), movie)).toEqual([]);
  });
});


describe("movie and episode protocol compatibility",()=>{
  it("honors resource-level overrides and exact identifier prefixes",async()=>{
    const {supportsAddonStreams, addonVideoId}=await import("@/lib/stremio-protocol");
    const manifest={id:"example",types:["movie"],idPrefixes:["tt125"],resources:["stream",{name:"stream",types:["series"],idPrefixes:["tt999"]}]};
    expect(supportsAddonStreams(manifest,"movie","tt1254207")).toBe(true);
    expect(supportsAddonStreams(manifest,"movie","tt1727587")).toBe(false);
    expect(supportsAddonStreams(manifest,"series","tt9991234:0:1")).toBe(true);
    expect(supportsAddonStreams(manifest,"series","tt1254207:1:2")).toBe(false);
    expect(supportsAddonStreams({id:"x",types:["movie"],idPrefixes:["other:"],resources:[{name:"stream",types:["series"]}]},"series","tt1234567:1:2")).toBe(true);
    expect(addonVideoId({type:"series",imdbId:"tt1234567",season:0,episode:1})).toBe("tt1234567:0:1");
    expect(addonVideoId({type:"series",imdbId:"tt1234567",season:1,episode:0})).toBeNull();
  });
  it("normalizes mixed responses but emits only exact reviewed catalogue references",async()=>{
    const {readApprovedStreams}=await import("@/lib/stremio-protocol");
    const hash="a".repeat(40);
    const response={streams:[
      {url:mp4,name:"240p",description:"Sample",behaviorHints:{filename:"sample.mp4",videoSize:1000,videoHash:"A".repeat(16),bingeGroup:"owned"}},
      {infoHash:hash.toUpperCase(),fileIdx:2,sources:["tracker:udp://untrusted.example:123"],subtitles:[{url:"https://untrusted.example/sub.srt"}],behaviorHints:{filename:"reviewed.mkv",notWebReady:true}},
      {infoHash:"b".repeat(40)}, {infoHash:hash,fileIdx:1},{url:mp4,infoHash:hash},{url:hls,behaviorHints:{notWebReady:true}},
      {url:hls,behaviorHints:{countryWhitelist:["usa"]}},{url:hls,behaviorHints:{proxyHeaders:{request:{Cookie:"secret"}}}},
      {url:mp4},{infoHash:hash,fileIdx:2},{externalUrl:"https://other.example"},
    ]};
    const results=readApprovedStreams(response,{approvedUrls:approved,approvedTorrents:new Map([[hash,{catalogueId:"reviewed",fileIndex:2}]])});
    expect(results).toEqual([
      {kind:"direct",url:mp4,format:"mp4",metadata:expect.objectContaining({name:"240p",description:"Sample",filename:"sample.mp4",videoSize:1000,videoHash:"a".repeat(16),bingeGroup:"owned"})},
      {kind:"torrent",catalogueId:"reviewed",metadata:expect.objectContaining({filename:"reviewed.mkv"})}
    ]);
    const encoded=JSON.stringify(results);
    for(const value of [hash,"tracker:","sub.srt","Cookie","secret","fileIdx","untrusted.example"])expect(encoded).not.toContain(value);
    expect(readApprovedStreams({streams:[{infoHash:hash,fileIdx:0}]},{approvedUrls:new Set(),approvedTorrents:new Map([[hash,{catalogueId:"reviewed"}]])})).toEqual([]);
    expect(readApprovedStreams({streams:[{infoHash:hash}]},{approvedUrls:new Set(),approvedTorrents:new Map([[hash,{catalogueId:"reviewed"}]])})[0]).toMatchObject({kind:"torrent",catalogueId:"reviewed"});
  });
  it("bounds metadata and ignores unsafe paths and invalid sizes",async()=>{
    const {readApprovedStreams}=await import("@/lib/stremio-protocol");
    const results=readApprovedStreams({streams:[{url:mp4,name:"x".repeat(1000),title:"legacy",behaviorHints:{filename:"../secret",videoSize:-1,videoHash:"invalid"}}]},{approvedUrls:approved});
    expect(results[0].metadata.name?.length).toBe(100);
    expect(results[0].metadata.description).toBe("legacy");
    expect(results[0].metadata.filename).toBeUndefined();
    expect(results[0].metadata.videoSize).toBeUndefined();
    expect(results[0].metadata.videoHash).toBeUndefined();
  });
});
