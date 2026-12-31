import WebTorrent from "webtorrent";
import FSChunkStore from "fs-chunk-store";
import { createWriteStream } from "node:fs";
import { stat, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";

import { MAX_BYTES } from "./input.mjs";
export { cleanMagnet, torrentInput, MAX_BYTES } from "./input.mjs";
const VIDEO = /\.(mp4|mkv|mov|webm|avi|m4v|mpg|mpeg|ts)$/i;

// Do not use a torrent's attacker-controlled filenames as filesystem paths.
export class PrivateStore extends FSChunkStore {
  constructor(pieceLength, opts) {
    super(pieceLength, { ...opts, addUID: false, files: opts.files.map((file, i) => ({
      path: `part-${i}`, length: file.length, offset: file.offset,
    })) });
  }
}

export function pickVideo(files, requested, limit = MAX_BYTES) {
  if (!Array.isArray(files) || files.length === 0 || files.length > 1000) throw new Error("Torrent contains too many files or no files.");
  const total = files.reduce((sum, f) => {
    if (!Number.isSafeInteger(f.length) || f.length < 0) throw new Error("Invalid torrent file length.");
    return sum + f.length;
  }, 0);
  if (total > limit) throw new Error("Torrent exceeds the configured size limit.");
  const candidates = files.filter((f) => VIDEO.test(f.name) && f.length > 0);
  if (requested) {
    const matches = candidates.filter((f) => f.path === requested || f.name === requested);
    if (matches.length === 1) return matches[0];
    throw new Error("The requested filename is missing or ambiguous.");
  }
  if (candidates.length !== 1) throw new Error("Select a single video with --file. Candidates: " + candidates.slice(0, 15).map((f) => JSON.stringify(f.path)).join(", "));
  return candidates[0];
}

/** Exact reviewed path/length and optional metadata index; no external index can
 * select a file. Reject ambiguous unpinned editions even if one video is larger. */
export function pickReviewedVideo(files, reviewedFile, limit = MAX_BYTES) {
  if (reviewedFile === undefined) return pickVideo(files, undefined, limit);
  if (!reviewedFile || typeof reviewedFile.path !== "string" || !Number.isSafeInteger(reviewedFile.length) || reviewedFile.length <= 0 ||
      reviewedFile.path.includes("\\") || /[\u0000-\u001f]/.test(reviewedFile.path) ||
      reviewedFile.path.split("/").some(part => !part || part === "." || part === "..") ||
      (reviewedFile.index !== undefined && (!Number.isInteger(reviewedFile.index) || reviewedFile.index < 0 || reviewedFile.index > 999))) throw new Error("Invalid reviewed file pin.");
  // Validate the whole descriptor even when only a single file will be read.
  if (!Array.isArray(files) || files.length === 0 || files.length > 1000) throw new Error("Invalid reviewed torrent file count.");
  const total = files.reduce((sum,f)=>{
    if(!Number.isSafeInteger(f.length) || f.length<0) throw new Error("Invalid torrent file length.");
    return sum+f.length;
  },0);
  if(total>limit) throw new Error("Torrent exceeds the configured size limit.");
  const matches=files.filter(f=>f.path===reviewedFile.path && VIDEO.test(f.name) && f.length>0);
  if(matches.length!==1 || matches[0].length!==reviewedFile.length ||
      (reviewedFile.index!==undefined && files[reviewedFile.index]!==matches[0])) throw new Error("Reviewed file does not match its pin.");
  return matches[0];
}

const close = (client) => new Promise((resolve) => client.destroy(() => resolve()));
export const waitReady = (torrent, signal) => new Promise((resolve, reject) => {
  const stop = () => { cleanup(); reject(signal.reason); };
  const ready = () => { cleanup(); resolve(); };
  function cleanup() { signal.removeEventListener("abort", stop); torrent.off("ready", ready); }
  signal.addEventListener("abort", stop, { once: true });
  torrent.once("ready", ready);
  if (signal.aborted) stop();
  else if (torrent.ready) ready();
});

/** Download the chosen verified file to a private temp directory; never start a public HTTP server. */
export async function downloadTorrent(input, dir, {
  requested, limit = MAX_BYTES, timeoutMs = 45 * 60_000, onProgress = () => {},
  // Test-only injection: no trackers/DHT and one loopback peer.
  localPeer,
} = {}) {
  const abort = new AbortController();
  const client = new WebTorrent({
    natUpnp: false, natPmp: false, lsd: false, webSeeds: false,
    maxConns: 30, uploadLimit: 128 * 1024, utp: false,
    ...(localPeer ? { dht: false, tracker: false, utPex: false } : {}),
  });
  const fail = (err) => abort.abort(err instanceof Error ? err : new Error("Torrent connection failed."));
  client.on("error", fail);
  const timer = setTimeout(() => fail(new Error("Torrent import timed out; no complete video was available.")), timeoutMs);
  const onInterrupt = () => fail(new Error("Import interrupted."));
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onInterrupt);
  let destination;
  try {
    const torrent = client.add(input, { path: path.join(dir, "pieces"), store: PrivateStore, deselect: true, destroyStoreOnDestroy: true });
    torrent.on("error", fail);
    if (localPeer) torrent.once("infoHash", () => torrent.addPeer(localPeer));
    await waitReady(torrent, abort.signal);
    const file = pickVideo(torrent.files, requested, limit);
    destination = path.join(dir, "video" + path.extname(file.name).toLowerCase());
    const progress = setInterval(() => onProgress(file.progress), 5000);
    try {
      await pipeline(file.createReadStream(), createWriteStream(destination, { flags: "wx" }), { signal: abort.signal });
    } finally { clearInterval(progress); }
    if ((await stat(destination)).size !== file.length) throw new Error("Received file length does not match torrent metadata.");
    onProgress(1);
    return destination;
  } catch (err) {
    if (destination) await rm(destination, { force: true });
    throw err;
  } finally {
    clearTimeout(timer);
    process.removeListener("SIGINT", onInterrupt);
    process.removeListener("SIGTERM", onInterrupt);
    await close(client);
  }
}

