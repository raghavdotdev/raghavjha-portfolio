import { describe, expect, it } from "vitest";
import { availableSources, imdbIdentifier, parseEpisodeIdentifier, parseMediaIdentifier, type AvailabilityRow } from "@/lib/media-identifiers";

const room = "room-1";
const media = parseMediaIdentifier("movie", "42")!;
const row = (p: Partial<AvailabilityRow> = {}): AvailabilityRow => ({
  id: "library-source", room_id: null, tmdb_id: 42, media_type: "movie", title: "Test",
  status: "ready", provider: "bundled", kind: "hls", duration_s: 600, rights_confirmed: true,
  renditions: [{ height: 720, kbps: 1000, ref: "private" }, { height: 360, kbps: 500 }, { height: 720, kbps: 1000 }],
  ...p,
});

describe("media identifiers and room availability", () => {
  it("validates identifiers and separates movie/TV namespaces", () => {
    expect(media).toEqual({ namespace: "tmdb", type: "movie", id: 42 });
    expect(parseMediaIdentifier("tv", "42")?.type).toBe("tv");
    for (const id of ["0", "-1", "01", "1.0", "1e2", "2147483648", "", "1&x=2"]) expect(parseMediaIdentifier("movie", id)).toBeNull();
    expect(parseMediaIdentifier("person", "42")).toBeNull();
    expect(imdbIdentifier("tt1234567")).toBe("tt1234567");
    expect(imdbIdentifier("tt123")).toBeNull();
  });
  it("returns only ready, rights-confirmed, matching room/library records", () => {
    const sources = availableSources([
      row(), row({ id: "room-source", room_id: room, provider: "managed" }),
      row({ id: "other-room", room_id: "room-2" }),
      row({ id: "tv", media_type: "tv" }), row({ id: "other-title", tmdb_id: 43 }),
      row({ id: "pending", status: "processing" }), row({ id: "unconfirmed", rights_confirmed: false }),
    ], media, room);
    expect(sources.map(s => s.id)).toEqual(["room-source", "library-source"]);
    expect(sources[0].qualities).toEqual([360, 720]);
    expect(sources[0].scope).toBe("room");
    expect(JSON.stringify(sources)).not.toContain("private");
    expect(availableSources([], media, room)).toEqual([]);
  });
});


it("identifies episodes without treating their series as a playable copy", () => {
  expect(parseEpisodeIdentifier("42","0","1")).toEqual({namespace:"tmdb",type:"episode",seriesId:42,season:0,episode:1});
  for (const [id,s,e] of [["42","-1","1"],["42","01","1"],["42","1","0"],["42","1","1e2"],["2147483648","1","1"]]) expect(parseEpisodeIdentifier(id,s,e)).toBeNull();
});

it("selects only the exact episode and prevents a series lookup returning a random episode", () => {
  const tv = parseMediaIdentifier("tv","42")!;
  const ep = parseEpisodeIdentifier("42","2","3")!;
  const rows = [
    row({id:"series",media_type:"tv"}),
    row({id:"correct",media_type:"tv",season_number:2,episode_number:3}),
    row({id:"other-episode",media_type:"tv",season_number:2,episode_number:4}),
    row({id:"other-season",media_type:"tv",season_number:1,episode_number:3}),
    row({id:"private",media_type:"tv",season_number:2,episode_number:3,room_id:"other"}),
    row({id:"not-authorized",media_type:"tv",season_number:2,episode_number:3,rights_confirmed:false}),
  ];
  expect(availableSources(rows,tv,room).map(s=>s.id)).toEqual(["series"]);
  expect(availableSources(rows,ep,room).map(s=>s.id)).toEqual(["correct"]);
});
