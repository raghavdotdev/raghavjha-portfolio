import "server-only";
import { reviewedStreamConfig } from "./env";
import { PlaybackIssue } from "./playback-issue";
import type { SourceRow } from "./providers";
import { streamEdition } from "../../media/torrent/stream-editions.mjs";

export function isReviewedStream(s: SourceRow) {
  return s.provider === "reviewed_torrent" && s.kind === "mp4" && !!s.room_id &&
    s.rights_confirmed === true && s.status === "ready" &&
    s.provider_config === null && !!streamEdition(s.ref);
}

const headers = () => new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
const failure = (status: number, message: string, method: string) =>
  new Response(method === "HEAD" ? null : message, { status, headers: { ...Object.fromEntries(headers()), "Content-Type": "text/plain; charset=utf-8" } });

/** Call only after requireSource has verified membership for this database row. No user URL,
 * token, tracker, hash, or request headers (except one validated range) reach the worker. */
export async function relayReviewedStream(source: SourceRow, req: Request, request: typeof fetch = fetch) {
  if (!isReviewedStream(source)) return failure(404, "Not found", req.method);
  const config = reviewedStreamConfig();
  if (!config) return failure(503, "Private progressive streaming is disabled", req.method);
  const range = req.headers.get("range");
  if (range && (!/^bytes=(?:\d{1,15}-\d{0,15}|-\d{1,15})$/.test(range))) {
    return failure(400, "Only one byte range is supported", req.method);
  }
  if (req.method !== "GET" && req.method !== "HEAD") return failure(405, "Method not allowed", req.method);
  // Limit time waiting for headers, not total playback time.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 80_000);
  let upstream: Response;
  try {
    upstream = await request(`http://127.0.0.1:${config.port}/video/${source.ref}`, {
      method: req.method, headers: { Authorization: `Bearer ${config.secret}`, ...(range ? { Range: range } : {}) },
      cache: "no-store", redirect: "error", signal: AbortSignal.any([req.signal, controller.signal]),
    });
  } catch { return failure(503, "Streaming worker unavailable. Try again or use the import option.", req.method); }
  finally { clearTimeout(timer); }
  const reject = async (status: number, message: string) => {
    await upstream.body?.cancel().catch(() => {});
    return failure(status, message, req.method);
  };
  if (upstream.status === 416) {
    const value = upstream.headers.get("content-range");
    await upstream.body?.cancel().catch(() => {});
    const out = headers();
    if (value && /^bytes \*\/\d+$/.test(value)) out.set("Content-Range", value);
    return new Response(null, { status: 416, headers: out });
  }
  if (upstream.status === 415) return reject(415, "This edition needs the download and conversion option.");
  if (![200, 206].includes(upstream.status)) return reject(503, "Video unavailable. Try again or use the import option.");
  const len = upstream.headers.get("content-length");
  const contentRange = upstream.headers.get("content-range");
  if (upstream.headers.get("content-type") !== "video/mp4" || !len || !/^\d{1,10}$/.test(len) ||
      Number(len) < 1 || Number(len) > 2_000_000_000 || upstream.headers.has("content-encoding") ||
      (upstream.status === 206 && (!range || !contentRange || !/^bytes \d+-\d+\/\d+$/.test(contentRange))) ||
      (range && upstream.status !== 206) || (req.method === "GET" && !upstream.body)) {
    return reject(502, "Unexpected streaming response");
  }
  if (upstream.status === 206 && contentRange) {
    const [start, end, total] = contentRange.slice(6).split(/[-/]/).map(Number);
    if (![start,end,total].every(Number.isSafeInteger) || total > 2_000_000_000 ||
        start > end || end >= total || end - start + 1 !== Number(len)) return reject(502, "Invalid streaming range");
    const [a,b] = range!.slice(6).split("-");
    const expectedStart = a ? Number(a) : Math.max(0, total - Number(b));
    const expectedEnd = a && b ? Math.min(total - 1, Number(b)) : total - 1;
    if (start !== expectedStart || end !== expectedEnd) return reject(502, "Unexpected streaming range");
  }
  const out = headers();
  out.set("Content-Type", "video/mp4");
  out.set("Content-Length", len);
  out.set("Accept-Ranges", "bytes");
  if (upstream.status === 206 && contentRange) out.set("Content-Range", contentRange);
  return new Response(req.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: out });
}

/** Ask the same loopback worker to choose direct MP4 or its bounded HLS conversion.
 * The caller must already have authorized the source row. */
export type ReviewedPlaybackMode = ({mode:"mp4"} | {mode:"hls";timeline:"seekable"|"event"}) & {fileIndex?:number};
export async function reviewedPlaybackMode(source: SourceRow, request: typeof fetch = fetch): Promise<ReviewedPlaybackMode> {
  const config = reviewedStreamConfig();
  if (!config || !isReviewedStream(source)) throw new PlaybackIssue(503,"worker_disabled","Progressive playback unavailable; use the reviewed import option.");
  try {
    const result = await request(`http://127.0.0.1:${config.port}/playback/${source.ref}`, {
      headers: { Authorization: `Bearer ${config.secret}` }, redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(110_000),
    });
    if (!result.ok) {
      await result.body?.cancel().catch(()=>{});
      if(result.status===409) throw new PlaybackIssue(409,"file_mismatch","The reviewed video file could not be verified. Choose another authorized source or import it.");
      if(result.status===415) throw new PlaybackIssue(415,"incompatible","This edition needs conversion. Enable the private conversion worker or use reviewed import.");
      if(result.status===504) throw new PlaybackIssue(504,"source_timeout","The reviewed source did not respond in time. Try again when peers are available.");
      if(result.status===404) throw new PlaybackIssue(404,"worker_catalogue_mismatch","The worker does not recognize this reviewed source. Check its deployment.");
      throw new PlaybackIssue(503,"worker_unavailable","The private streaming worker is busy or unavailable. Try again or import and convert.");
    }
    const length = Number(result.headers.get("content-length"));
    if (result.headers.get("content-type") !== "application/json" || !Number.isSafeInteger(length) || length < 1 || length > 128 || !result.body) {
      await result.body?.cancel().catch(() => {});
      throw new PlaybackIssue(502,"worker_response","The private worker returned an invalid playback response.");
    }
    const reader=result.body.getReader();const chunks:Uint8Array[]=[];let total=0;
    try {for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>length){await reader.cancel();throw new Error("oversized");}chunks.push(value);}}
    finally {reader.releaseLock();}
    if(total!==length) throw new PlaybackIssue(502,"worker_response","The private worker returned an incomplete playback response.");
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && (body.mode==="mp4" || body.mode==="hls") && (body.fileIndex===undefined ||
        (Number.isInteger(body.fileIndex) && body.fileIndex>=0 && body.fileIndex<=999))) {
      const file=body.fileIndex===undefined?{}:{fileIndex:body.fileIndex};
      if(body.mode==="mp4") return {mode:"mp4",...file};
      if(process.env.AFTERHOURS_LIVE_TRANSCODE!=="1") throw new PlaybackIssue(415,"incompatible","Live conversion is disabled in the web app. Use reviewed import.");
      return {mode:"hls",timeline:body.timeline==="seekable"?"seekable":"event",...file};
    }
    throw new PlaybackIssue(502,"worker_response","The private worker returned an invalid playback response.");
  } catch(error) {
    if(error instanceof PlaybackIssue) throw error;
    throw new PlaybackIssue(503,"worker_unavailable","The private streaming worker is unavailable. Try again or import and convert.");
  }
}

const isHlsAsset = (value: string) => /^(?:index\.m3u8|v[01]\.m3u8|(?:v[01]-)?segment-\d{5}\.ts)$/.test(value);
export async function relayReviewedHls(source: SourceRow, asset: string, req: Request, request: typeof fetch = fetch) {
  if (!isReviewedStream(source) || !isHlsAsset(asset)) return failure(404, "Not found", req.method);
  const config = reviewedStreamConfig();
  if (!config || process.env.AFTERHOURS_LIVE_TRANSCODE !== "1") return failure(503, "Live conversion is disabled", req.method);
  if (!["GET","HEAD"].includes(req.method)) return failure(405, "Method not allowed", req.method);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 80_000);
  let upstream: Response;
  try {
    upstream = await request(`http://127.0.0.1:${config.port}/hls/${source.ref}/${asset}`, {
      method: req.method, headers: { Authorization: `Bearer ${config.secret}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.any([req.signal, controller.signal]),
    });
  } catch { return failure(503, "Live conversion unavailable; use the import option.", req.method); }
  finally { clearTimeout(timer); }
  const reject = async (status: number) => {
    await upstream.body?.cancel().catch(() => {});
    return failure(status, "Converted media unavailable; try again or use the import option.", req.method);
  };
  if (upstream.status !== 200) return reject(upstream.status === 404 ? 404 : 503);
  const playlist = asset.endsWith(".m3u8");
  const type = playlist ? "application/vnd.apple.mpegurl" : "video/mp2t";
  const length = Number(upstream.headers.get("content-length"));
  if (upstream.headers.get("content-type") !== type || !Number.isSafeInteger(length) ||
      length <= 0 || length > (playlist ? 256_000 : 16_000_000) || upstream.headers.has("content-encoding")) return reject(502);
  const out = headers(); out.set("Content-Type",type); out.set("Content-Length",String(length));
  if (req.method === "HEAD") { await upstream.body?.cancel().catch(() => {}); return new Response(null,{headers:out}); }
  if (!upstream.body) return reject(502);
  if (!playlist) return new Response(upstream.body,{headers:out});
  // Prevent any unexpected playlist URI from sending a browser outside this authorized route.
  const reader = upstream.body.getReader();
  const data: Uint8Array[] = []; let received = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if(done) break;
      received += value.byteLength;
      if(received > length) { await reader.cancel(); return failure(502,"Invalid playlist",req.method); }
      data.push(value);
    }
  } catch { return failure(502,"Invalid playlist",req.method); }
  finally { reader.releaseLock(); }
  const bytes = Buffer.concat(data);
  const text = bytes.toString("utf8");
  if (bytes.length !== length || !text.startsWith("#EXTM3U") || text.split(/\r?\n/).some(line =>
      line && (line.startsWith("#") ? /URI\s*=/i.test(line) : !(asset === "index.m3u8" ? /^(?:v[01]\.m3u8|segment-\d{5}\.ts)$/ : new RegExp("^"+asset.slice(0,2)+"-segment-\\d{5}\\.ts$")).test(line)))) return failure(502,"Invalid playlist",req.method);
  return new Response(bytes,{headers:out});
}
