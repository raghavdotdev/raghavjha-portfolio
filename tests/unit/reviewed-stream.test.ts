import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { relayReviewedStream } from "@/lib/reviewed-stream";
import { resolve, type SourceRow } from "@/lib/providers";
import { GET, HEAD } from "@/app/api/reviewed-stream/[id]/route";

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
  vi.stubEnv("AFTERHOURS_STREAM_SECRET", secret);
  vi.stubEnv("AFTERHOURS_STREAM_PORT", "8788");
  vi.stubEnv("VERCEL", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("resolves only approved room records to a same-origin video path and never exposes the worker key", async () => {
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
  expect(requireSource).toHaveBeenCalledWith(source.id);
});
