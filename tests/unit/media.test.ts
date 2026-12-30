import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaProviderRegistry, mediaUrlProblem, toPlayable, type MediaSource } from "@/lib/media-registry";
import { groupMp4s } from "@/lib/probe";
import { resolve, type SourceRow } from "@/lib/providers";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

const src = (p: Partial<MediaSource> = {}): MediaSource => ({ id: "1", title: "T", url: "https://cdn.example.com/a.mp4", type: "mp4", ...p });
const from = (...s: MediaSource[]) => new MediaProviderRegistry<null>().register({ id: "x", name: "X", getSources: async () => s });
const row = (p: Partial<SourceRow>) => ({ id: "f1", title: "T", status: "ready", kind: "mp4", ref: "r", renditions: [], subtitles: [], provider_config: null, ...p }) as SourceRow;

describe("media registry", () => {
  it("refuses duplicates and unknown providers", async () => {
    const r = from(src());
    expect(() => r.register({ id: "x", name: "Again", getSources: async () => [] })).toThrow(/already/);
    await expect(r.getSources("nope", null)).rejects.toThrow(/does not know/);
  });
  it("passes on web video only", async () => {
    const ok = [src(), src({ url: "/api/media/1/master.m3u8", type: "hls" })];
    expect(await from(...ok, src({ url: "magnet:?xt=urn:btih:0" }), src({ url: "//evil.example/a.mp4" }), src({ url: "javascript:alert(1)" })).getSources("x", null)).toEqual(ok);
    await expect(from(src({ url: "magnet:?xt=urn:btih:0" })).getSources("x", null)).rejects.toThrow(/no playable video/);
  });
  it("keeps the provider's own reason for failing", async () => {
    const r = new MediaProviderRegistry<null>().register({ id: "x", name: "X", getSources: async () => { throw new Error("key missing"); } });
    await expect(r.getSources("x", null)).rejects.toThrow("key missing");
  });
  it("orders MP4 sizes and leaves HLS to its playlist", () => {
    expect(toPlayable([src({ url: "/b", quality: 720, bitrate: 1800 }), src({ url: "/a", quality: 360, bitrate: 600 })])).toEqual({
      kind: "mp4", url: "/b", variants: [{ height: 360, kbps: 600, url: "/a" }, { height: 720, kbps: 1800, url: "/b" }],
    });
    expect(toPlayable([src({ url: "/m.m3u8", type: "hls" })])).toEqual({ kind: "hls", url: "/m.m3u8", variants: [] });
  });
});

describe("links an administrator adds", () => {
  const file = (p: object = {}) => ({ url: "https://x.test/a.mp4", duration: 600, width: 640, height: 360, seekable: true, size: 45_000_000, ...p });
  it("must be https, and never carry a password", () => {
    expect(mediaUrlProblem("https://x.test/a.mp4")).toBeNull();
    for (const bad of ["magnet:?xt=urn:btih:0", "http://x.test/a.mp4", "ftp://x.test/a", "https://me:pw@x.test/a.mp4", "a.mp4"]) expect(mediaUrlProblem(bad), bad).toBeTruthy();
  });
  it("become named qualities with their real bitrates", () => {
    const r = groupMp4s([file({ url: "https://x.test/b.mp4", width: 1280, height: 720, duration: 600.4, size: 0 }), file()]);
    expect(r).toMatchObject({ kind: "mp4", duration: 600, guessed: true });
    expect(r.renditions.map((x) => [x.height, x.kbps, x.ref])).toEqual([[360, 600, "https://x.test/a.mp4"], [720, 2200, "https://x.test/b.mp4"]]);
  });
  it("are refused when they could not stay in sync", () => {
    expect(() => groupMp4s([file(), file({ height: 720, duration: 620 })])).toThrow(/different lengths/);
    expect(() => groupMp4s([file(), file()])).toThrow(/same size/);
    expect(() => groupMp4s([file({ seekable: false })])).toThrow(/skipping/);
    expect(() => groupMp4s([file({ height: 0 })])).toThrow(/no finished video/);
  });
});

describe("the app's providers", () => {
  it("resolves library, link, archive and own-copy films", async () => {
    expect(await resolve(row({ provider: "bundled", kind: "hls", ref: "/samples/m.m3u8" }))).toMatchObject({ kind: "hls", url: "/samples/m.m3u8" });
    expect(await resolve(row({ provider: "direct", ref: "https://a.example/v.mp4" }))).toMatchObject({ kind: "mp4", url: "https://a.example/v.mp4", variants: [] });
    const a = await resolve(row({ provider: "archive", ref: "item", renditions: [{ height: 720, kbps: 2000, ref: "big one.mp4" }, { height: 360, kbps: 500, ref: "small.mp4" }] }));
    expect(a.variants.map((v) => v.url)).toEqual(["https://archive.org/download/item/small.mp4", "https://archive.org/download/item/big%20one.mp4"]);
    const m = await resolve(row({ provider: "managed", ref: "https://x.test/big.mp4", renditions: [{ height: 720, kbps: 2000, ref: "https://x.test/big.mp4" }, { height: 240, kbps: 300, ref: "https://x.test/small.mp4" }] }));
    expect(m.variants.map((v) => v.url)).toEqual(["https://x.test/small.mp4", "https://x.test/big.mp4"]);
    expect(await resolve(row({ provider: "managed", kind: "hls", ref: "https://x.test/m.m3u8", renditions: [{ height: 720, kbps: 2000 }] }))).toMatchObject({ kind: "hls", url: "https://x.test/m.m3u8", variants: [] });
    expect(await resolve(row({ provider: "local", kind: "file" }))).toMatchObject({ kind: "file", url: "" });
  });
  it("signs a licensed service's MP4 sizes", async () => {
    vi.stubEnv("CLUB_KEY", "k");
    vi.stubEnv("STREAM_PROVIDERS", JSON.stringify([{ id: "club", name: "Club", kind: "mp4", url: "https://c.example/{ref}/{quality}.mp4?e={expires}&s={token}", secretEnv: "CLUB_KEY", qualities: [{ height: 360, kbps: 600 }, { height: 720, kbps: 1800 }] }]));
    const p = await resolve(row({ provider: "configured", provider_config: "club", ref: "abc" }));
    expect(p.variants.map((v) => v.height)).toEqual([360, 720]);
    expect(p.variants[0].url).toMatch(/^https:\/\/c\.example\/abc\/360\.mp4\?e=\d+&s=[0-9a-f]{64}$/);
    vi.stubEnv("CLUB_KEY", "");
    await expect(resolve(row({ provider: "configured", provider_config: "club" }))).rejects.toThrow(/signing key/);
  });
});
