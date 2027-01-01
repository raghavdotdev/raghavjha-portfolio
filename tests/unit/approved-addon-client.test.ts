import { describe, expect, it, vi } from "vitest";
import { lookupApprovedMovie, type ApprovedAddonConfig } from "@/lib/approved-addon-client";

vi.mock("server-only", () => ({}));
const url = "https://media.example.test/owned.mp4";
const config: ApprovedAddonConfig = { manifestUrl: "https://addon.example.test/catalog/manifest.json", trustedOrigin: "https://addon.example.test", expectedAddonId: "owner.library" };
const film = { id: "owned", title: "Owned video", imdbId: "tt1234567", approvedUrls: new Set([url]) };
const json = (value: unknown) => Response.json(value);
const manifest = { id: "owner.library", types: ["movie"], resources: ["stream"] };
const mock = () => vi.fn<typeof fetch>()
  .mockResolvedValueOnce(json(manifest))
  .mockResolvedValueOnce(json({ streams: [{ url }, { infoHash: "not-approved" }, { url: "https://media.example.test/other.mp4" }] }));

describe("approved add-on client", () => {
  it("returns only previously approved video and refuses redirects", async () => {
    const request = mock();
    const results = await lookupApprovedMovie(config, film, request);
    expect(results.map(s => s.url)).toEqual([url]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.every(([, options]) => options?.redirect === "error")).toBe(true);
    expect(String(request.mock.calls[0][0])).toBe(config.manifestUrl);
    expect(String(request.mock.calls[1][0])).toBe("https://addon.example.test/catalog/stream/movie/tt1234567.json");
  });
  it("does not contact an add-on for an invalid or unapproved film", async () => {
    const request = mock();
    expect(await lookupApprovedMovie(config, { ...film, approvedUrls: new Set() }, request)).toEqual([]);
    expect(await lookupApprovedMovie(config, { ...film, imdbId: "../secret" }, request)).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });
  it("rejects unexpected origins or manifests", async () => {
    const request = mock();
    await expect(lookupApprovedMovie({ ...config, trustedOrigin: "https://other.example.test" }, film, request)).rejects.toThrow(/configuration/);
    expect(request).not.toHaveBeenCalled();
    const wrong = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ ...manifest, id: "different" }));
    await expect(lookupApprovedMovie(config, film, wrong)).rejects.toThrow(/manifest/);
    expect(wrong).toHaveBeenCalledTimes(1);
  });
  it("rejects oversized or non-JSON responses", async () => {
    const big = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ data: "x".repeat(300000) }));
    await expect(lookupApprovedMovie(config, film, big)).rejects.toThrow(/size limit/);
    const html = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("<html>not JSON</html>"));
    await expect(lookupApprovedMovie(config, film, html)).rejects.toThrow(/did not return JSON/);
  });
});


it("requests a series-only manifest using the series IMDb identifier and exact episode",async()=>{
  const {lookupApprovedStreams}=await import("@/lib/approved-addon-client");
  const request=vi.fn<typeof fetch>()
    .mockResolvedValueOnce(json({id:config.expectedAddonId,types:["series"],resources:["stream"],idPrefixes:["tt"]}))
    .mockResolvedValueOnce(json({streams:[{url,behaviorHints:{filename:"episode.mp4"}}]}));
  const result=await lookupApprovedStreams(config,{type:"series",imdbId:"tt1234567",season:0,episode:2},{approvedUrls:new Set([url])},request);
  expect(result[0]).toMatchObject({kind:"direct",format:"mp4",metadata:{filename:"episode.mp4"}});
  expect(String(request.mock.calls[1][0])).toBe("https://addon.example.test/catalog/stream/series/tt1234567:0:2.json");
});

it("does not request a stream when the verified manifest excludes the identifier",async()=>{
  const {lookupApprovedStreams}=await import("@/lib/approved-addon-client");
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(json({id:config.expectedAddonId,types:["movie"],resources:["stream"],idPrefixes:["tt999"]}));
  expect(await lookupApprovedStreams(config,{type:"movie",imdbId:"tt1234567"},{approvedUrls:new Set([url])},request)).toEqual([]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("resolves a torrent response to a reviewed catalogue ID, not a raw hash",async()=>{
  const {lookupApprovedStreams}=await import("@/lib/approved-addon-client");
  const hash="c".repeat(40);
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(json(manifest)).mockResolvedValueOnce(json({streams:[{infoHash:hash},{infoHash:"d".repeat(40)}]}));
  const result=await lookupApprovedStreams(config,{type:"movie",imdbId:"tt1234567"},{approvedUrls:new Set(),approvedTorrents:new Map([[hash,{catalogueId:"reviewed"}]])},request);
  expect(result).toHaveLength(1);expect(result[0]).toMatchObject({kind:"torrent",catalogueId:"reviewed"});
  expect(JSON.stringify(result)).not.toContain(hash);
});

it("checks embedded manifest capabilities without requiring an operator-supplied manifest ID", async () => {
  const { EMBEDDED_ADDON } = await import("@/lib/addon-config");
  const { verifyApprovedAddon } = await import("@/lib/approved-addon-client");
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json(manifest));
  expect(String(await verifyApprovedAddon(EMBEDDED_ADDON,request))).toBe(EMBEDDED_ADDON.manifestUrl);
  const unsupported=vi.fn<typeof fetch>().mockResolvedValueOnce(json({...manifest,resources:["catalog"]}));
  await expect(verifyApprovedAddon(EMBEDDED_ADDON,unsupported)).rejects.toThrow(/manifest/);
  const spoofed=vi.fn<typeof fetch>();
  await expect(verifyApprovedAddon({...EMBEDDED_ADDON,manifestUrl:config.manifestUrl,trustedOrigin:config.trustedOrigin},spoofed)).rejects.toThrow(/configuration/);
  expect(spoofed).not.toHaveBeenCalled();
});
