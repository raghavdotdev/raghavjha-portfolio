import type { MediaSource } from "./media-registry";

/** Offline, intentionally narrow subset of the Stremio add-on protocol.
 * Nothing here fetches an add-on, imports a torrent, or authorizes playback.
 */
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function supportsMovieStreams(manifest: unknown): boolean {
  if (!record(manifest) || typeof manifest.id !== "string" || !manifest.id.trim() ||
      !Array.isArray(manifest.types) || !manifest.types.includes("movie") ||
      !Array.isArray(manifest.resources)) return false;
  return manifest.resources.some(resource =>
    resource === "stream" || (
      record(resource) && resource.name === "stream" &&
      (!("types" in resource) || (
        Array.isArray(resource.types) && resource.types.includes("movie")
      ))
    )
  );
}

/** The caller supplies the exact HTTPS addresses already approved for this title.
 * Untrusted metadata alone is never sufficient to add a new playable address.
 */
export function readApprovedMovieStreams(
  response: unknown,
  approvedUrls: ReadonlySet<string>,
  film: { id: string; title: string },
): MediaSource[] {
  if (!record(response) || !Array.isArray(response.streams)) return [];
  const seen = new Set<string>();
  const sources: MediaSource[] = [];
  for (const stream of response.streams.slice(0, 100)) {
    if (!record(stream) || typeof stream.url !== "string" ||
        stream.url.length > 2000 || !approvedUrls.has(stream.url) ||
        "infoHash" in stream || "fileIdx" in stream ||
        "behaviorHints" in stream || "externalUrl" in stream || "ytId" in stream) continue;
    let url: URL;
    try { url = new URL(stream.url); } catch { continue; }
    if (url.protocol !== "https:" || url.username || url.password ||
        url.hash || seen.has(url.href)) continue;
    const path = url.pathname.toLowerCase();
    const type = path.endsWith(".m3u8") ? "hls" : path.endsWith(".mp4") ? "mp4" : null;
    if (!type) continue;
    seen.add(url.href);
    sources.push({ id: `${film.id}:addon:${sources.length}`, title: film.title, url: stream.url, type });
  }
  return sources;
}
