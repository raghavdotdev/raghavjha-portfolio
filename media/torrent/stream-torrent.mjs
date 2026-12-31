import WebTorrent from "webtorrent";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrivateStore, pickVideo, waitReady } from "./download.mjs";
import { StreamProblem } from "./stream-core.mjs";
import { probeMp4 } from "./stream-probe.mjs";

const MAX_BYTES = 2_000_000_000;
/** Only called with a pinned reviewed-catalogue magnet from the private CLI. */
export async function openReviewedStream(magnet,signal,{localPeer} = {}) {
  const dir = await mkdtemp(path.join(tmpdir(),"afterhours-stream-"));
  let client, closing;
  const abort = new AbortController();
  const combined = AbortSignal.any([signal,abort.signal]);
  const close = () => closing ??= (async () => {
    abort.abort(new Error("Stream session closed"));
    try { if (client) await new Promise(resolve => client.destroy(() => resolve())); }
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
    await waitReady(torrent,AbortSignal.any([combined,AbortSignal.timeout(45_000)]));
    const file = pickVideo(torrent.files,undefined,MAX_BYTES);
    if (!await probeMp4(file,combined)) throw new StreamProblem(415,"This edition needs the existing download and conversion workflow");
    if (combined.aborted) throw combined.reason;
    return {
      length:file.length, contentType:"video/mp4",
      read(range) { if (combined.aborted) throw new StreamProblem(503,"Peer session disconnected"); return file.createReadStream(range); },
      close: async () => { signal.removeEventListener("abort",stop); await close(); },
    };
  } catch (err) {
    signal.removeEventListener("abort",stop);
    await close();
    throw err;
  }
}

