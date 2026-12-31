import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { realpath, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import ip from "ip";

test("pinned tracker resolves only the audited local integer formatter, not the npm ip package",async()=>{
  const require=createRequire(import.meta.resolve("bittorrent-tracker"));
  const expected=fileURLToPath(new URL("./vendor/tracker-ip/index.js",import.meta.url));
  assert.equal(await realpath(require.resolve("ip")),expected);
  assert.deepEqual(Object.keys(ip),["toString"]);
  assert.equal(ip.toString(0),"0.0.0.0");
  assert.equal(ip.toString(0x7f000001),"127.0.0.1");
  assert.equal(ip.toString(0xffffffff),"255.255.255.255");
  for(const v of [-1,2**32,1.2,"127.1",Buffer.from([127,0,0,1]),null]) assert.throws(()=>ip.toString(v),TypeError);
  const lock=JSON.parse(await readFile(new URL("./package-lock.json",import.meta.url),"utf8"));
  assert.equal(lock.packages["node_modules/bittorrent-tracker"].version,"11.2.3");
  assert.ok(lock.packages["node_modules/ip"].link);
  assert.deepEqual(Object.entries(lock.packages).filter(([p,row])=>p && row.dependencies?.ip).map(([p])=>p),["node_modules/bittorrent-tracker"]);
});
