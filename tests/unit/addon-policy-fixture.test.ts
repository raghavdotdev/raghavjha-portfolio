import { afterEach, expect, it, vi } from "vitest";
import type { AddonAuthorizationPolicy } from "@/lib/addon-authorization-policy";
import { lookupApprovedStreams } from "@/lib/approved-addon-client";
import { prepareAddonPlayback } from "@/lib/addon-playback";
import type { SourceRow } from "@/lib/providers";

vi.mock("server-only", () => ({}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("exercises provider discovery and playback preparation with a test-only policy and no live services", async () => {
  vi.stubEnv("APPROVED_STREMIO_ADDONS", "");
  const noNetwork = vi.fn(() => { throw new Error("Unexpected live request"); });
  vi.stubGlobal("fetch", noNetwork);
  const entry = {
    id: "fixture", name: "Fixture", manifestUrl: "https://addon.example.test/manifest.json",
    expectedAddonId: "fixture.media", trustedOrigin: "https://addon.example.test",
  };
  const url = "https://video.example.test/fixture.mp4";
  const row = { id:"fixture-source",room_id:"fixture-room",status:"ready",rights_confirmed:true,
    provider:"direct",kind:"mp4",ref:url,renditions:[],subtitles:[],provider_config:null } as unknown as SourceRow;
  // This policy is local to the test. It is never imported by server routes.
  const policy: AddonAuthorizationPolicy = {
    providers: () => [entry],
    providerForLink: link => link === entry.manifestUrl ? entry : undefined,
    providerForId: id => id === entry.id ? entry : undefined,
    source: async source => source.id === row.id
      ? {identity:{type:"movie",imdbId:"tt1234567"},approval:{approvedUrls:new Set([url])}}
      : null,
  };
  const config = await policy.providerForLink(entry.manifestUrl);
  const grant = await policy.source(row);
  expect(config).toEqual(entry);
  expect(await policy.providerForId(entry.id)).toEqual(entry);
  expect(await policy.source({...row,id:"unknown"})).toBeNull();
  if (!config || !grant) throw new Error("Fixture configuration missing");
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({id:entry.expectedAddonId,types:["movie"],resources:["stream"]}))
    .mockResolvedValueOnce(Response.json({streams:[{url,name:"Test fixture"},{url:"https://other.example.test/unknown.mp4"}]}));
  const matches = await lookupApprovedStreams(config, grant.identity, grant.approval, request);
  expect(matches).toHaveLength(1);
  expect(await prepareAddonPlayback(row,matches)).toEqual({kind:"direct",playback:"mp4"});
  expect(request).toHaveBeenCalledTimes(2);
  expect(noNetwork).not.toHaveBeenCalled();
});
