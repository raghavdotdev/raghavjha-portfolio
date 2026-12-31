import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import WebTorrent from "webtorrent";
import { cleanMagnet, pickVideo, torrentInput, downloadTorrent } from "./download.mjs";
import { transcode } from "../transcode.mjs";
import { downloadInChild } from "./download-process.mjs";

test("only a v1 info hash and supported trackers survive magnet parsing", () => {
  const hash = "a".repeat(40);
  const u = new URL(cleanMagnet(`magnet:?xt=urn:btih:${hash}&xs=https://example.com/seed&ws=https://example.com/file&tr=udp%3A%2F%2Ftracker.example%3A80`));
  assert.equal(u.searchParams.get("xt"), "urn:btih:" + hash);
  assert.equal(u.searchParams.has("xs"), false);
  assert.equal(u.searchParams.has("ws"), false);
  assert.equal(u.searchParams.get("tr"), "udp://tracker.example:80");
  assert.throws(() => cleanMagnet("https://example.com/movie.torrent"), /magnet/);
  assert.throws(() => cleanMagnet("magnet:?xt=bad"), /infohash/);
});
test("video selection requires explicit choice if ambiguous and checks size", () => {
  const a = { name: "A.mp4", path: "movie/A.mp4", length: 100 };
  const b = { name: "B.mkv", path: "movie/B.mkv", length: 200 };
  assert.equal(pickVideo([a, { name: "readme.txt", length: 10 }]), a);
  assert.throws(() => pickVideo([a, b]), /Select a single/);
  assert.equal(pickVideo([a,b], b.path), b);
  assert.throws(() => pickVideo([a,b], b.path, 299), /size limit/);
  assert.throws(() => pickVideo([{ name: "bad.mp4", length: -1 }]), /Invalid/);
});
test("local descriptor accepts files only, and only one input mode", async () => {
  await assert.rejects(torrentInput({ magnet: "x", torrent: "y" }), /exactly one/);
  await assert.rejects(torrentInput({ torrent: "video.mp4" }), /descriptor/);
});
test("downloads a generated silent video from a loopback-only seeder", { timeout: 25_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "afterhours-torrent-test-"));
  const client = new WebTorrent({ dht: false, tracker: false, lsd: false, natUpnp: false, natPmp: false, utp: false, webSeeds: false });
  t.after(async () => { await new Promise((r) => client.destroy(r)); await rm(dir, { recursive: true, force: true }); });
  const input = path.join(dir, "original.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=640x360:r=15", "-t", "2", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", input]);
  const seeded = await new Promise((resolve, reject) => {
    client.once("error", reject);
    client.seed(input, { announce: [], private: true }, resolve);
  });
  const outputDir = path.join(dir, "download");
  await mkdir(outputDir);
  const descriptor = path.join(dir, "original.torrent");
  await writeFile(descriptor, seeded.torrentFile);
  const output = await downloadInChild({ torrent: descriptor }, outputDir, { limit: 1_000_000, timeoutMs: 15_000, localPeer: "127.0.0.1:" + client.torrentPort });
  assert.deepEqual(await readFile(output), await readFile(input));
  const magnetDir = path.join(dir, "magnet");
  await mkdir(magnetDir);
  const magnetOutput = await downloadTorrent(cleanMagnet(seeded.magnetURI), magnetDir, { timeoutMs: 15_000, localPeer: "127.0.0.1:" + client.torrentPort });
  assert.deepEqual(await readFile(magnetOutput), await readFile(input));
  const hlsDir = path.join(dir, "hls");
  const result = await transcode(output, hlsDir, { maxHeight: 360 });
  assert.deepEqual(result.renditions.map((r) => r.height), [240, 360]);
  assert.equal(result.duration, 2);
  const playlist = await readFile(path.join(hlsDir, "master.m3u8"), "utf8");
  assert.match(playlist, /240p\.m3u8/);
  assert.match(playlist, /360p\.m3u8/);
  for (const h of [240, 360]) execFileSync("ffmpeg", ["-v", "error", "-i", path.join(hlsDir, `${h}p.m3u8`), "-f", "null", "-"]);
});

test("times out safely when there is no peer", { timeout: 10_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "afterhours-timeout-"));
  try {
    await assert.rejects(downloadTorrent("magnet:?xt=urn:btih:" + "a".repeat(40), dir, { timeoutMs: 400, localPeer: "127.0.0.1:1" }), /timed out/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});


test("reviewed multi-file selection checks exact path and size", async () => {
  const {pickReviewedVideo}=await import("./download.mjs");
  const files=[{name:"episode.mp4",path:"series/episode.mp4",length:100},{name:"extras.mp4",path:"series/extras.mp4",length:20}];
  assert.equal(pickReviewedVideo(files,{path:"series/episode.mp4",length:100}),files[0]);
  assert.throws(()=>pickReviewedVideo(files,{path:"episode.mp4",length:100}),/pin/);
  assert.throws(()=>pickReviewedVideo(files,{path:"series/episode.mp4",length:99}),/pin/);
  assert.throws(()=>pickReviewedVideo(files,undefined),/single video/);
  assert.throws(()=>pickReviewedVideo(files,{path:"../episode.mp4",length:100}),/pin/);
});

test("reviewed multi-file pin verifies exact path even with duplicate basenames and rejects mismatched index",async()=>{
  const {pickReviewedVideo}=await import("./download.mjs");
  const files=[{name:"episode.mp4",path:"one/episode.mp4",length:100},{name:"episode.mp4",path:"two/episode.mp4",length:101}];
  assert.equal(pickReviewedVideo(files,{path:"two/episode.mp4",length:101,index:1}),files[1]);
  assert.throws(()=>pickReviewedVideo(files,{path:"two/episode.mp4",length:101,index:0}),/pin/);
  assert.throws(()=>pickReviewedVideo(files,{path:"two/episode.mp4",length:101,index:1},200),/size limit/);
});
