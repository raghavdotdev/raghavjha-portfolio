import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { relayReviewedStream, relayReviewedHls, reviewedPlaybackMode } from "@/lib/reviewed-stream";
import { resolve, type SourceRow } from "@/lib/providers";
import { GET, HEAD } from "@/app/api/reviewed-stream/[id]/route";
import { GET as HLS_GET } from "@/app/api/reviewed-hls/[id]/[asset]/route";

vi.mock("server-only", () => ({}));
const { requireSource } = vi.hoisted(() => ({ requireSource: vi.fn() }));
vi.mock("@/lib/api", () => ({
  requireSource,
  handler: (fn: (...args: unknown[]) => Promise<Response>) => async (...args: unknown[]) => {
    try { return await fn(...args); }
    catch (e) { if (e instanceof Response) return e; throw e; }
  },
}));

const secret = "test-only-".repeat(4);
const source: SourceRow = {
  id: "a0000000-0000-4000-8000-000000000001", room_id: "r1", provider: "reviewed_torrent",
  kind: "mp4", ref: "sintel", provider_config: null, rights_confirmed: true,
  status: "ready", title: "Sintel", subtitles: [], renditions: [],
  year: 2010, synopsis: "", license: "CC BY 3.0", attribution: "", still: null,
  tmdb_id: null, media_type: null, duration_s: null, error: null, created_at: "",
};
const req = (range?: string, method = "GET") => new Request("https://afterhours.test/api/reviewed-stream/id", {
  method, headers: { Cookie: "not-for-worker", ...(range ? { Range: range } : {}) },
});
const partial = () => new Response("234", { status: 206, headers: {
  "Content-Type": "video/mp4", "Content-Length": "3", "Content-Range": "bytes 2-4/10",
  "Set-Cookie": "bad=1",
} });

beforeEach(() => {
  vi.stubEnv("AFTERHOURS_PROGRESSIVE_ENABLED", "1");
  vi.stubEnv("AFTERHOURS_LIVE_TRANSCODE", "0");
  vi.stubEnv("AFTERHOURS_STREAM_SECRET", secret);
  vi.stubEnv("AFTERHOURS_STREAM_PORT", "8788");
  vi.stubEnv("VERCEL", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("resolves only approved room records to a same-origin video path and never exposes the worker key", async () => {
  const body=JSON.stringify({mode:"mp4",fileIndex:0});
  vi.stubGlobal("fetch",vi.fn<typeof fetch>().mockResolvedValue(new Response(body,{headers:{"Content-Type":"application/json","Content-Length":String(body.length)}})));
  expect(await resolve(source)).toMatchObject({ kind: "mp4", url: `/api/reviewed-stream/${source.id}`, variants: [] });
  for (const attrs of [{ rights_confirmed: false }, { ref: "magnet:?arbitrary" }, { room_id: null }, { provider_config: "external" }]) {
    await expect(resolve({ ...source, ...attrs })).rejects.toThrow(/unavailable/);
  }
  vi.stubEnv("AFTERHOURS_PROGRESSIVE_ENABLED", "0");
  await expect(resolve(source)).rejects.toThrow(/unavailable/);
});

it("rejects disabled, unreviewed and malformed range requests before connecting", async () => {
  const fetcher = vi.fn<typeof fetch>();
  expect((await relayReviewedStream({ ...source, ref: "https://example.test" }, req(), fetcher)).status).toBe(404);
  expect((await relayReviewedStream(source, req("bytes=0-2,5-8"), fetcher)).status).toBe(400);
  vi.stubEnv("VERCEL", "1");
  expect((await relayReviewedStream(source, req(), fetcher)).status).toBe(503);
  expect(fetcher).not.toHaveBeenCalled();
});

it("forwards only the range and private bearer; preserves streaming headers and no cookies", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(partial());
  const r = await relayReviewedStream(source, req("bytes=2-4"), fetcher);
  expect(fetcher).toHaveBeenCalledWith("http://127.0.0.1:8788/video/sintel", expect.objectContaining({
    method: "GET", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer " + secret, Range: "bytes=2-4" },
  }));
  expect(r.status).toBe(206);
  expect(r.headers.get("content-range")).toBe("bytes 2-4/10");
  expect(r.headers.get("cache-control")).toBe("private, no-store");
  expect(r.headers.get("set-cookie")).toBeNull();
  expect(await r.text()).toBe("234");
});

it("handles HEAD, invalid ranges, unavailable formats, timeouts and invalid upstream metadata", async () => {
  const fetcher = vi.fn<typeof fetch>();
  fetcher.mockResolvedValueOnce(new Response(null, {status: 200, headers: {"Content-Type":"video/mp4","Content-Length":"10"}}));
  expect((await relayReviewedStream(source, req(undefined, "HEAD"), fetcher)).headers.get("content-length")).toBe("10");
  fetcher.mockResolvedValueOnce(new Response(null, {status: 416, headers: {"Content-Range":"bytes */10"}}));
  expect((await relayReviewedStream(source, req("bytes=99-"), fetcher)).headers.get("content-range")).toBe("bytes */10");
  fetcher.mockResolvedValueOnce(new Response(null, {status: 415}));
  expect((await relayReviewedStream(source, req(), fetcher)).status).toBe(415);
  fetcher.mockRejectedValueOnce(new Error("worker stopped"));
  expect((await relayReviewedStream(source, req(), fetcher)).status).toBe(503);
  fetcher.mockResolvedValueOnce(partial());
  expect((await relayReviewedStream(source, req("bytes=0-2"), fetcher)).status).toBe(502);
});

it("requires successful room authorization before GET and HEAD can reach the worker", async () => {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
  const params = { params: Promise.resolve({ id: source.id }) };
  requireSource.mockRejectedValue(new Response(null, { status: 404 }));
  expect((await GET(req(), params)).status).toBe(404);
  expect((await HEAD(req(undefined, "HEAD"), params)).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled();
  requireSource.mockResolvedValue({ source });
  fetcher.mockResolvedValue(partial());
  expect((await GET(req("bytes=2-4"), params)).status).toBe(206);
  expect(requireSource).toHaveBeenCalledWith(source.id, true);
});


it("resolves a converted playlist only after the worker selects HLS", async () => {
  vi.stubEnv("AFTERHOURS_LIVE_TRANSCODE", "1");
  const body = JSON.stringify({mode:"hls"});
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body,{headers:{"Content-Type":"application/json","Content-Length":String(body.length)}}));
  vi.stubGlobal("fetch",fetcher);
  expect(await resolve(source)).toMatchObject({kind:"hls",url:`/api/reviewed-hls/${source.id}/index.m3u8`});
  expect(fetcher).toHaveBeenCalledWith("http://127.0.0.1:8788/playback/sintel",expect.objectContaining({headers:{Authorization:"Bearer "+secret}}));
  const denied = vi.fn<typeof fetch>();
  await expect(reviewedPlaybackMode({...source,rights_confirmed:false},denied)).rejects.toThrow(/unavailable/);
  expect(denied).not.toHaveBeenCalled();
});

it("validates HLS assets and never forwards user paths, foreign playlist URIs, or cookies", async () => {
  vi.stubEnv("AFTERHOURS_LIVE_TRANSCODE","1");
  const fetcher = vi.fn<typeof fetch>();
  expect((await relayReviewedHls(source,"../secret",req(),fetcher)).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled();
  const playlist = "#EXTM3U\n#EXTINF:4,\nsegment-00000.ts\n";
  fetcher.mockResolvedValueOnce(new Response(playlist,{headers:{"Content-Type":"application/vnd.apple.mpegurl","Content-Length":String(playlist.length)}}));
  const r = await relayReviewedHls(source,"index.m3u8",req(),fetcher);
  expect(r.status).toBe(200);
  expect(await r.text()).toBe(playlist);
  expect(fetcher).toHaveBeenCalledWith("http://127.0.0.1:8788/hls/sintel/index.m3u8",expect.objectContaining({headers:{Authorization:"Bearer "+secret}}));
  const malicious="#EXTM3U\n#EXTINF:4,\nhttps://example.test/video.ts\n";
  fetcher.mockResolvedValueOnce(new Response(malicious,{headers:{"Content-Type":"application/vnd.apple.mpegurl","Content-Length":String(malicious.length)}}));
  expect((await relayReviewedHls(source,"index.m3u8",req(),fetcher)).status).toBe(502);
  requireSource.mockRejectedValue(new Response(null,{status:404}));
  vi.stubGlobal("fetch",fetcher);
  fetcher.mockClear();
  expect((await HLS_GET(req(),{params:Promise.resolve({id:source.id,asset:"segment-00000.ts"})})).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled();
});

it("accepts adaptive manifests and rejects cross-variant and external paths", async () => {
  vi.stubEnv("AFTERHOURS_LIVE_TRANSCODE","1");
  const fetcher=vi.fn<typeof fetch>();
  const response=(body:string)=>new Response(body,{headers:{"Content-Type":"application/vnd.apple.mpegurl","Content-Length":String(body.length)}});
  for (const [asset,body,status] of [
    ["index.m3u8","#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=550000\nv0.m3u8\n",200],
    ["v1.m3u8","#EXTM3U\n#EXTINF:4,\nv1-segment-00000.ts\n",200],
    ["v1.m3u8","#EXTM3U\n#EXTINF:4,\nv0-segment-00000.ts\n",502],
    ["index.m3u8","#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=550000\nhttps://example.org/v0.m3u8\n",502],
  ] as const) {
    fetcher.mockResolvedValueOnce(response(body));
    expect((await relayReviewedHls(source,asset,req(),fetcher)).status).toBe(status);
  }
});

it("propagates the worker’s indexed timeline without treating it as growing EVENT media", async () => {
  vi.stubEnv("AFTERHOURS_LIVE_TRANSCODE","1");
  const body=JSON.stringify({mode:"hls",timeline:"seekable"});
  vi.stubGlobal("fetch",vi.fn<typeof fetch>().mockResolvedValue(new Response(body,{headers:{"Content-Type":"application/json","Content-Length":String(body.length)}})));
  expect(await resolve(source)).toMatchObject({kind:"hls",timeline:"seekable",url:`/api/reviewed-hls/${source.id}/index.m3u8`});
});

it("always checks the actual worker even when live conversion is disabled, and maps failures",async()=>{
  const request=vi.fn<typeof fetch>();
  for(const [status,code] of [[409,"file_mismatch"],[415,"incompatible"],[504,"source_timeout"],[503,"worker_unavailable"],[404,"worker_catalogue_mismatch"]] as const){
    request.mockResolvedValueOnce(new Response("private internal text",{status}));
    await expect(reviewedPlaybackMode(source,request)).rejects.toMatchObject({status,code});
  }
  const json=JSON.stringify({mode:"hls",timeline:"event",fileIndex:0});
  request.mockResolvedValueOnce(new Response(json,{headers:{"Content-Type":"application/json","Content-Length":String(json.length)}}));
  await expect(reviewedPlaybackMode(source,request)).rejects.toMatchObject({status:415,code:"incompatible"});
  expect(request).toHaveBeenCalledTimes(6);
});
