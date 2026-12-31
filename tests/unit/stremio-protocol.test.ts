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
