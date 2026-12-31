#!/usr/bin/env node
import { createSessionPool, createStreamingServer, StreamProblem } from "./stream-core.mjs";
import { CATALOG, resolveCatalog } from "./catalog.mjs";
import { openReviewedStream } from "./stream-torrent.mjs";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { "confirm-rights": {type:"boolean"} } });
if (!values["confirm-rights"]) throw new Error("Explicitly confirm rights to stream and upload the reviewed catalogue to peers");
const secret = process.env.AFTERHOURS_STREAM_SECRET;
if (["SUPABASE_SECRET_KEY","SUPABASE_SERVICE_ROLE_KEY","S3_ACCESS_KEY_ID","S3_SECRET_ACCESS_KEY"].some(k=>process.env[k])) throw new Error("Do not pass database or storage credentials to the peer streaming worker");
if (!secret || secret.length < 32 || !/^[!-~]+$/.test(secret)) throw new Error("Set AFTERHOURS_STREAM_SECRET to a random secret of at least 32 characters");
const port = Number(process.env.AFTERHOURS_STREAM_PORT || 8788);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid streaming port");
const catalogue = new Set(CATALOG.map(film => film.id));
const pool = createSessionPool({
  open: (id, signal) => {
    if (!catalogue.has(id)) throw new StreamProblem(404,"Unknown reviewed film");
    const item = CATALOG.find(film => film.id === id);
    return openReviewedStream(resolveCatalog({catalog:id}).magnet,signal,{reviewedFile:item.file,seekable:process.env.AFTERHOURS_SEEKABLE_HLS === "1",transcode:process.env.AFTERHOURS_LIVE_TRANSCODE === "1"});
  }
});
const server = createStreamingServer({pool,catalogue,secret});
server.on("error", () => { console.error("Private streaming listener failed"); void shutdown().finally(() => { process.exitCode = 1; }); });
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close();
  server.closeAllConnections();
  await pool.close();
}
process.once("SIGTERM", () => { void shutdown(); });
process.once("SIGINT", () => { void shutdown(); });
server.listen(port,"127.0.0.1", () => console.log("Private reviewed-film streaming service listening on loopback only"));

