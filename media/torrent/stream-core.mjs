import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { pipeline } from "node:stream/promises";

export function parseRange(value, length) {
  if (!Number.isSafeInteger(length) || length < 1) throw new Error("Invalid file length");
  if (value === undefined) return { start: 0, end: length - 1, partial: false };
  if (typeof value !== "string") return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!m || (!m[1] && !m[2])) return null;
  const a = m[1] ? Number(m[1]) : null;
  const b = m[2] ? Number(m[2]) : null;
  if ([a,b].some(n => n !== null && !Number.isSafeInteger(n))) return null;
  if (a === null) return b > 0 ? { start: Math.max(0, length-b), end: length-1, partial: true } : null;
  if (a >= length || (b !== null && b < a)) return null;
  return { start: a, end: Math.min(length-1, b ?? length-1), partial: true };
}

export class StreamProblem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Deduplicate pending and active sessions. Idle and hard lifetime expiry both close the underlying resource. */
export function createSessionPool({ open, maxSessions = 2, maxReaders = 8, idleMs = 120_000, lifetimeMs = 7_200_000, now = Date.now }) {
  const entries = new Map();
  let stopped = false;
  async function drop(id, e) {
    if (e.closing) return e.closing;
    e.controller.abort(new Error("Session closed"));
    e.closing = e.promise.then(s => s.close(), () => {}).finally(() => { if (entries.get(id) === e) entries.delete(id); });
    return e.closing;
  }
  const sweep = () => Promise.allSettled([...entries].filter(([,e]) => now()-e.started >= lifetimeMs || (!e.active && now()-e.last >= idleMs)).map(([id,e]) => drop(id,e)));
  const timer = setInterval(() => { void sweep(); }, Math.min(idleMs, 1000));
  timer.unref();
  return {
    async acquire(id) {
      if (stopped) throw new StreamProblem(503, "Streaming service stopped");
      let e = entries.get(id);
      if (!e) {
        if (entries.size >= maxSessions) throw new StreamProblem(503, "Streaming capacity reached; try later");
        e = { controller: new AbortController(), active: 0, started: now(), last: now() };
        e.promise = Promise.resolve().then(() => open(id, e.controller.signal));
        entries.set(id,e);
        e.promise.catch(() => { if (!e.closing && entries.get(id) === e) entries.delete(id); });
      }
      if (e.closing || e.active >= maxReaders) throw new StreamProblem(503, "Session busy; try later");
      e.active++;
      let released = false;
      const release = () => { if (!released) { released = true; e.active--; e.last = now(); } };
      try {
        const session = await e.promise;
        if (e.controller.signal.aborted || session.healthy?.() === false) {
          void drop(id,e).catch(()=>{});
          throw new StreamProblem(503, "Session expired; try again");
        }
        return { session, signal: e.controller.signal, release };
      } catch (err) { release(); throw err; }
    },
    sweep,
    async close() {
      stopped = true;
      clearInterval(timer);
      await Promise.allSettled([...entries].map(([id,e]) => drop(id,e)));
    }
  };
}

function allowed(authorization, secret) {
  const expected = Buffer.from("Bearer " + secret);
  const got = Buffer.from(typeof authorization === "string" ? authorization : "");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** Internal HTTP only. The website gateway must verify room authorization for every resource. */
export function createStreamingServer({ pool, catalogue, secret, readTimeoutMs = 30_000, maxRequests = 16 }) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Use a streaming secret of at least 32 characters");
  let inflight = 0;
  const server = createServer(async (req,res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const fail = (status, message) => { if (!res.headersSent) { res.statusCode = status; res.setHeader("Content-Type","text/plain; charset=utf-8"); res.end(message); } else res.destroy(); };
    if (!allowed(req.headers.authorization,secret)) return fail(401,"Unauthorized");
    if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow","GET, HEAD"); return fail(405,"Method not allowed"); }
    const match = /^\/(video|playback|hls)\/([a-z0-9-]+)(?:\/(index\.m3u8|v[01]\.m3u8|(?:v[01]-)?segment-\d{5}\.ts))?$/.exec(req.url ?? "");
    if (!match || !catalogue.has(match[2]) || (match[1] === "hls") !== !!match[3]) return fail(404,"Not found");
    if (inflight >= maxRequests) return fail(503,"Streaming capacity reached; try later");
    inflight++;
    let lease, stream, timer;
    const abort = new AbortController();
    const disconnected = () => abort.abort(new Error("Client disconnected"));
    res.once("close", disconnected);
    // Do not wait indefinitely for a disconnected client or for stalled peers.
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => abort.abort(new Error("Video read stalled")),readTimeoutMs); };
    let removeAbort;
    try {
      lease = await pool.acquire(match[2]);
      if (abort.signal.aborted || res.destroyed) return;
      const abortLease = () => abort.abort(lease.signal.reason);
      lease.signal.addEventListener("abort",abortLease,{once:true});
      removeAbort = () => lease.signal.removeEventListener("abort",abortLease);
      if (lease.signal.aborted) abortLease();
      const { session } = lease;
      if (match[1] === "playback") {
        const body = JSON.stringify({mode:session.mode ?? "mp4",...(Number.isInteger(session.fileIndex) && session.fileIndex>=0 && session.fileIndex<=999 ? {fileIndex:session.fileIndex} : {}),...(session.timeline === "seekable" ? {timeline:"seekable"} : {})});
        res.setHeader("Content-Type","application/json");
        res.setHeader("Content-Length",Buffer.byteLength(body));
        res.end(req.method==="HEAD" ? undefined : body);
        return;
      }
      if (match[1] === "hls") {
        if (session.mode !== "hls") return fail(404,"Not found");
        if (req.headers.range) return fail(400,"HLS assets do not support byte ranges");
        const asset=await session.asset(match[3],abort.signal);
        if (res.destroyed) { asset.body?.destroy?.();return; }
        res.setHeader("Content-Type",asset.type);
        res.setHeader("Content-Length",asset.length);
        if (req.method==="HEAD") {asset.body?.destroy?.();res.end();return;}
        if (Buffer.isBuffer(asset.body)) {res.end(asset.body);return;}
        stream=asset.body;stream.on("data",arm);arm();
        await pipeline(stream,res,{signal:abort.signal});
        return;
      }
      if (session.mode === "hls") return fail(415,"Use the converted HLS playback mode");
      const range = parseRange(req.headers.range,session.length);
      res.setHeader("Accept-Ranges","bytes");
      if (!range) { res.setHeader("Content-Range","bytes */"+session.length); return fail(416,"Invalid range"); }
      res.statusCode = range.partial ? 206 : 200;
      res.setHeader("Content-Type",session.contentType);
      res.setHeader("Content-Length",range.end-range.start+1);
      if (range.partial) res.setHeader("Content-Range",`bytes ${range.start}-${range.end}/${session.length}`);
      if (req.method === "HEAD") { res.end(); return; }
      stream = session.read({start:range.start,end:range.end});
      // pipeline enforces backpressure and destroys the reader when a client seeks/disconnects.
      stream.on("data",arm);
      arm();
      await pipeline(stream,res,{signal:abort.signal});
    } catch (err) {
      if (!res.destroyed) {
        if (!res.headersSent) {
          res.removeHeader("Content-Length"); res.removeHeader("Content-Range");
          fail(err instanceof StreamProblem ? err.status : 503,err instanceof StreamProblem ? err.message : "Video temporarily unavailable; retry or import for conversion");
        } else res.destroy();
      }
    } finally {
      clearTimeout(timer);
      stream?.destroy();
      removeAbort?.();
      res.off("close",disconnected);
      lease?.release();
      inflight--;
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5000;
  server.maxConnections = maxRequests * 2;
  return server;
}

