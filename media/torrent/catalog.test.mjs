import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG, findCatalog, formatCatalog, resolveCatalog } from "./catalog.mjs";
import { cleanMagnet } from "./input.mjs";

test("all catalogue entries are uniquely identified and point to reviewed editions", () => {
  assert.equal(CATALOG.length, 3);
  assert.equal(new Set(CATALOG.map(x => x.id)).size, CATALOG.length);
  for (const item of CATALOG) {
    assert.match(item.infoHash, /^[a-f0-9]{40}$/);
    assert.equal(item.license, "CC BY 3.0");
    assert.match(item.licenseUrl, /^https:\/\/[a-z]+\.blender\.org\//);
    assert.ok(Object.isFrozen(item));
  }
});
test("search matches title, id, year and does not invent unknown movies", () => {
  assert.equal(findCatalog("  SINTEL 2010  ")[0].id, "sintel");
  assert.equal(findCatalog("big-buck")[0].id, "big-buck-bunny");
  assert.equal(findCatalog("Tears Steel")[0].id, "tears-of-steel");
  assert.equal(findCatalog("unlisted commercial movie").length, 0);
  assert.equal(findCatalog().length, CATALOG.length);
  assert.match(formatCatalog("sintel"), /durian\.blender\.org/);
  assert.match(formatCatalog("unknown"), /No reviewed/);
});
test("catalogue resolution pins magnet and rights while preserving room and user confirmation", () => {
  const resolved = resolveCatalog({ catalog: "sintel", room: "room", "confirm-rights": true });
  assert.equal(resolved.title, "Sintel");
  assert.match(resolved.license, /Blender Foundation/);
  assert.equal(resolved.room, "room");
  assert.equal(resolved["confirm-rights"], true);
  assert.equal(resolved.magnet, cleanMagnet(resolved.magnet));
  assert.equal(new URL(resolved.magnet).searchParams.get("xt"), "urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10");
  assert.equal(resolveCatalog({catalog:"sintel"})["confirm-rights"], undefined);
});
test("catalogue refuses unknown IDs and conflicting overrides", () => {
  assert.throws(() => resolveCatalog({catalog:"unknown"}), /not found/);
  for (const key of ["title","license","torrent","magnet","file"]) assert.throws(() => resolveCatalog({catalog:"sintel", [key]:"override"}), /cannot be combined/);
  const manual = {magnet:"manual"};
  assert.equal(resolveCatalog(manual), manual);
});
