import "server-only";
import { reviewedStreamConfig } from "./env";
import type { SourceRow } from "./providers";

const reviewed = new Set(["big-buck-bunny", "sintel", "tears-of-steel"]);
export function isReviewedStream(s: SourceRow) {
  return s.provider === "reviewed_torrent" && s.kind === "mp4" && !!s.room_id &&
    s.rights_confirmed === true && s.status === "ready" &&
    s.provider_config === null && reviewed.has(s.ref);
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
