import "server-only";
import { streamEdition, streamEditionIdentity } from "../../media/torrent/stream-editions.mjs";
import { isReviewedStream } from "./reviewed-stream";
import type { SourceRow } from "./providers";
import type { AddonIdentity, ApprovedAddonStreams } from "./stremio-protocol";
import { imdbIdentifier } from "./media-identifiers";
import * as tmdb from "./tmdb";

/** Build approval from an existing authorized database source, not from provider output.
 * The reviewed torrent identity is bound to the same catalogue used by the worker. */
export async function addonSourceApproval(source: SourceRow): Promise<{identity:AddonIdentity;approval:ApprovedAddonStreams}|null> {
  if (source.status !== "ready" || source.rights_confirmed !== true) return null;
  if (isReviewedStream(source)) {
    const item = streamEdition(source.ref);
    if (!item) return null;
    return {identity:streamEditionIdentity(item) as AddonIdentity,approval:{approvedUrls:new Set(),approvedTorrents:new Map([[item.infoHash,{catalogueId:item.id,...(item.file?.index !== undefined ? {fileIndex:item.file.index} : {verifyDeclaredIndex:true})}]])}};
  }
  if (!["direct","managed"].includes(source.provider) || !source.tmdb_id || !Number.isInteger(source.tmdb_id) ||
      source.tmdb_id < 1 || source.tmdb_id > 2147483647 || !source.media_type || !["mp4","hls"].includes(source.kind)) return null;
  const approvedUrls = new Set([source.ref]);
  // Only the existing administrator-managed MP4 variants may be matched.
  if (source.provider==="managed" && source.kind==="mp4") for (const rendition of source.renditions) {
    if (rendition.ref) approvedUrls.add(rendition.ref);
  }
  const meta = await tmdb.detail(source.media_type,source.tmdb_id);
  const imdbId = imdbIdentifier(meta.imdb_id);
  if (!imdbId || meta.tmdb_id !== source.tmdb_id || meta.media_type !== source.media_type) return null;
  if (source.media_type==="movie") {
    if (source.season_number != null || source.episode_number != null) return null;
    return {identity:{type:"movie",imdbId},approval:{approvedUrls}};
  }
  // Stremio uses the SERIES IMDb ID and exact season/episode coordinates, not
  // an episode's own IMDb ID. Generic TV rows cannot be interpreted as episodes.
  const season=source.season_number, episode=source.episode_number;
  if (season==null || episode==null || !Number.isInteger(season) || season<0 || season>9999 ||
      !Number.isInteger(episode) || episode<1 || episode>9999) return null;
  return {identity:{type:"series",imdbId,season,episode},approval:{approvedUrls}};
}
