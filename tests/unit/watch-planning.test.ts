import { describe, expect, it } from "vitest";
import { archiveSearchUrl, openCandidates, openLicense } from "@/lib/archive-discovery";
import { renditionBytes, watchEstimate } from "@/lib/quality";

describe("watch planning", () => {
  const film = { provider: "archive", duration_s: 7200, renditions: [{ height: 360, kbps: 500 }, { height: 720, kbps: 1500, bytes: 1_200_000_000 }] };
  it("estimates each device's selected auto quality and remaining time", () => {
    expect(watchEstimate(film, 360)).toEqual({ height: 360, bytes: 450_000_000 });
    expect(watchEstimate(film, 1080, 3600)).toEqual({ height: 720, bytes: 600_000_000 });
  });
  it("does not treat unknown sizes as free", () => {
    expect(renditionBytes({ kbps: 0 }, 7200)).toBeNull();
    expect(renditionBytes({ kbps: 500 }, null)).toBeNull();
    expect(watchEstimate({ ...film, renditions: [] }, 360)).toBeNull();
    expect(watchEstimate({ ...film, provider: "local", renditions: [] }, 360)).toEqual({ height: null, bytes: 0 });
  });
  it("shows a higher quality if that's the only available rendition", () => {
    expect(watchEstimate({ ...film, renditions: [film.renditions[1]] }, 360)?.height).toBe(720);
  });
});

describe("open video discovery", () => {
  it("requires recognized license links from Creative Commons", () => {
    expect(openLicense("http://creativecommons.org/licenses/by/4.0/")).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(openLicense("https://creativecommons.org/publicdomain/zero/1.0/")).not.toBeNull();
    expect(openLicense("https://creativecommons.org.evil.example/licenses/by/4.0/")).toBeNull();
    expect(openLicense("https://creativecommons.org/licenses/by-nd/4.0/")).toBeNull();
    expect(openLicense("Public domain")).toBeNull();
  });
  it("keeps search metadata only, de-duplicates and rejects invalid items", () => {
    const valid = { identifier: "open-film", title: "Open Film", year: 2020, licenseurl: "https://creativecommons.org/licenses/by/4.0/" };
    expect(openCandidates([valid, valid, { ...valid, identifier: "../secret" }, { ...valid, identifier: "unlicensed", licenseurl: "" }])).toEqual([{ identifier: "open-film", title: "Open Film", year: "2020", license: valid.licenseurl }]);
  });
  it("does not let a title break the search phrase", () => {
    const url = archiveSearchUrl('Film" OR *:*');
    expect(url.origin).toBe("https://archive.org");
    expect(url.searchParams.get("q")).toBe('mediatype:movies AND title:"Film  OR *:*" AND licenseurl:*');
  });
});
