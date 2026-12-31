import "server-only";
import { imdbIdentifier } from "./media-identifiers";
import { readApprovedMovieStreams, supportsMovieStreams } from "./stremio-protocol";
import type { MediaSource } from "./media-registry";

/** Server-owned configuration only. Never construct this from a browser request. */
export type ApprovedAddonConfig = {
  manifestUrl: string;
  expectedAddonId: string;
  /** Exact origin verified by the operator, not a host supplied by a viewer. */
  trustedOrigin: string;
};
export type ApprovedMovie = {
  id: string;
  title: string;
  imdbId: string;
  /** Verified URLs for this film, loaded from the approved catalogue. */
  approvedUrls: ReadonlySet<string>;
};

const MAX_JSON_BYTES = 256 * 1024;
async function readJson(url: URL, request: typeof fetch): Promise<unknown> {
  const res = await request(url, {
    headers: { Accept: "application/json" },
    redirect: "error", credentials: "omit", cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok || !res.body || !res.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
    throw new Error("The approved add-on did not return JSON.");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let data = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_JSON_BYTES) throw new Error("Add-on response exceeds the size limit.");
      data += decoder.decode(value, { stream: true });
    }
    data += decoder.decode();
    return JSON.parse(data) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Explicit opt-in client for a trusted direct-video add-on.
 * This cannot discover or import new unapproved sources or handle torrent responses.
 */
export async function lookupApprovedMovie(
  config: ApprovedAddonConfig,
  film: ApprovedMovie,
  request: typeof fetch = fetch,
): Promise<MediaSource[]> {
  const imdb = imdbIdentifier(film.imdbId);
  if (!imdb || !film.approvedUrls.size) return [];
  const manifestUrl = await verifyApprovedAddon(config, request);
  const response = await readJson(new URL(`stream/movie/${imdb}.json`, manifestUrl), request);
  return readApprovedMovieStreams(response, film.approvedUrls, film);
}

/** Validate only the preconfigured manifest, never a viewer-provided URL. */
export async function verifyApprovedAddon(config: ApprovedAddonConfig, request: typeof fetch = fetch): Promise<URL> {
  const manifestUrl = new URL(config.manifestUrl);
  if (manifestUrl.protocol !== "https:" || manifestUrl.origin !== config.trustedOrigin ||
      manifestUrl.username || manifestUrl.password || manifestUrl.search || manifestUrl.hash ||
      !manifestUrl.pathname.endsWith("/manifest.json") || !config.expectedAddonId.trim()) {
    throw new Error("Invalid approved add-on configuration.");
  }
  const manifest = await readJson(manifestUrl, request);
  if (!supportsMovieStreams(manifest) ||
      (manifest as { id: string }).id !== config.expectedAddonId) {
    throw new Error("The approved add-on manifest did not match.");
  }
  return manifestUrl;
}
