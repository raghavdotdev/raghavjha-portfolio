import WebTorrent from "webtorrent";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrivateStore, pickReviewedVideo, waitReady } from "./download.mjs";
import { StreamProblem } from "./stream-core.mjs";
import { probeMp4 } from "./stream-probe.mjs";
import { startSeekableHls } from "./stream-seek.mjs";
import { startProgressiveHls } from "./stream-transcode.mjs";

const MAX_BYTES = 2_000_000_000;
/** Only called with a pinned reviewed-catalogue magnet from the private CLI. */
export async function openReviewedStream(magnet,signal,{localPeer, transcode = false, seekable = false, reviewedFile, metadataTimeoutMs = 45_000} = {}) {
  const dir = await mkdtemp(path.join(tmpdir(),"afterhours-stream-"));
  let client, closing, conversion;
  const abort = new AbortController();
  const combined = AbortSignal.any([signal,abort.signal]);
  const close = () => closing ??= (async () => {
    abort.abort(new Error("Stream session closed"));
    try { await conversion?.close(); if (client) await new Promise(resolve => client.destroy(() => resolve())); }
    finally { await rm(dir,{recursive:true,force:true}); }
  })();
  const stop = () => { void close().catch(() => {}); };
  try {
    if (signal.aborted) throw signal.reason;
    client = new WebTorrent({natUpnp:false,natPmp:false,lsd:false,webSeeds:false,maxConns:30,uploadLimit:128*1024,utp:false,
      // Test-only injection, never supplied by the HTTP handler or CLI.
      ...(localPeer ? {dht:false,tracker:false,utPex:false} : {})});
    const fail = () => { void close().catch(() => {}); };
    client.on("error",fail);
    signal.addEventListener("abort",stop,{once:true});
    const torrent = client.add(magnet,{path:path.join(dir,"pieces"),store:PrivateStore,deselect:true,destroyStoreOnDestroy:true});
    torrent.on("error",fail);
    if (localPeer) torrent.once("infoHash", () => torrent.addPeer(localPeer));
    const deadline=AbortSignal.timeout(metadataTimeoutMs);
    try { await waitReady(torrent,AbortSignal.any([combined,deadline])); }
    catch(err) { if(deadline.aborted && !combined.aborted) throw new StreamProblem(504,"Reviewed source metadata unavailable; try again later"); throw err; }
    let file;
    try { file=pickReviewedVideo(torrent.files,reviewedFile,MAX_BYTES); }
    catch { throw new StreamProblem(409,"Reviewed video file selection could not be verified"); }
    const fileIndex=torrent.files.indexOf(file);
    if(fileIndex<0 || fileIndex>999) throw new StreamProblem(409,"Reviewed video file selection could not be verified");
    const direct = await probeMp4(file,combined,{strictAvailability:true});
    if (!direct) {
      if (!transcode) throw new StreamProblem(415,"This edition needs the existing download and conversion workflow");
      if (seekable) {
        try { conversion = await startSeekableHls(file,combined); } catch { if (combined.aborted) throw combined.reason; }
      }
      conversion ??= await startProgressiveHls(file,path.join(dir,"hls"),combined,{adaptive:true});
      if (combined.aborted) { await conversion.close(); throw combined.reason; }
      return { ...conversion, fileIndex, close: async () => { signal.removeEventListener("abort",stop); await close(); } };
    }
    if (combined.aborted) throw combined.reason;
    return {
      mode:"mp4", fileIndex, length:file.length, contentType:"video/mp4", healthy:()=>!combined.aborted,
      read(range) { if (combined.aborted) throw new StreamProblem(503,"Peer session disconnected"); return file.createReadStream(range); },
      close: async () => { signal.removeEventListener("abort",stop); await close(); },
    };
  } catch (err) {
    signal.removeEventListener("abort",stop);
    await close();
    throw err;
  }
}

