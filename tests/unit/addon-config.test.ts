import { describe, expect, it } from "vitest";
import { addonManifestLink, configuredAddons, EMBEDDED_ADDON, findApprovedAddon, parseApprovedAddons } from "@/lib/addon-config";

const entry = { id: "example", name: "Owned videos", expectedAddonId: "owner.library", manifestUrl: "https://addon.example.test/private/manifest.json", trustedOrigin: "https://addon.example.test" };
const config = parseApprovedAddons(JSON.stringify([entry]));
describe("approved add-on link management", () => {
  it("accepts only an exact operator-approved manifest", () => {
    expect(findApprovedAddon(config, entry.manifestUrl)).toEqual(entry);
    expect(findApprovedAddon(config, "stremio://addon.example.test/private/manifest.json")).toEqual(entry);
    expect(findApprovedAddon(config, "https://addon.example.test/other/manifest.json")).toBeUndefined();
    expect(findApprovedAddon(config, "https://unverified.example.test/private/manifest.json")).toBeUndefined();
  });
  it("rejects unsafe or malformed links", () => {
    for (const value of ["http://addon.example.test/private/manifest.json", "https://user:pass@addon.example.test/manifest.json", "https://addon.example.test/manifest.json?secret=x", "https://addon.example.test/manifest.json#test", "https://addon.example.test/path", "not a url"]) expect(addonManifestLink(value)).toBeNull();
  });
  it("fails closed for bad, duplicate or mismatched allowlists", () => {
    expect(parseApprovedAddons(undefined)).toEqual([]);
    expect(parseApprovedAddons("invalid JSON")).toEqual([]);
    expect(parseApprovedAddons(JSON.stringify([entry, entry]))).toEqual([]);
    expect(parseApprovedAddons(JSON.stringify([{ ...entry, trustedOrigin: "https://other.example.test" }]))).toEqual([]);
  });
});

 it("includes the fixed manifest without environment setup and prevents overrides", () => {
  expect(configuredAddons(undefined)).toEqual([EMBEDDED_ADDON]);
  expect(configuredAddons("invalid JSON")).toEqual([EMBEDDED_ADDON]);
  expect(configuredAddons(JSON.stringify([{...entry,id:EMBEDDED_ADDON.id}]))).toEqual([EMBEDDED_ADDON]);
  expect(configuredAddons(JSON.stringify([entry]))).toEqual([EMBEDDED_ADDON,entry]);
});
