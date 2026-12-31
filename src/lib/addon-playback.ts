import "server-only";
import type { SourceRow } from "./providers";
import { resolve } from "./providers";
import { reviewedPlaybackMode, isReviewedStream } from "./reviewed-stream";
import { PlaybackIssue } from "./playback-issue";
import type { AddonStream } from "./stremio-protocol";

export type AddonPreparation = {kind:"torrent"; playback:"mp4"|"hls"; timeline?:"event"|"seekable"} |
  {kind:"direct";playback:"mp4"|"hls";variantIndex?:number};

/** Recheck the returned match against the same source that already passed room RLS
 * and rights checks. The worker request contains only the reviewed catalogue ID.
 * Provider indices are assertions to verify AFTER the worker chooses its own file. */
export async function prepareAddonPlayback(source:SourceRow, streams:AddonStream[]):Promise<AddonPreparation> {
  if(source.status!=="ready" || source.rights_confirmed!==true) throw new PlaybackIssue(404,"source_unavailable","Source is no longer available.");
  if(isReviewedStream(source)){
    const candidates=streams.filter(s=>s.kind==="torrent").filter(s=>s.catalogueId===source.ref);
    if(!candidates.length) throw new PlaybackIssue(404,"no_match","The add-on did not return a matching authorized torrent.");
    const mode=await reviewedPlaybackMode(source);
    if(!candidates.some(s=>s.declaredFileIndex===undefined || s.declaredFileIndex===mode.fileIndex))
      throw new PlaybackIssue(409,"file_mismatch","The add-on's file index does not match the worker's reviewed video. Choose another source.");
    return {kind:"torrent",playback:mode.mode,...(mode.mode==="hls"?{timeline:mode.timeline}:{})};
  }
  if(!["direct","managed"].includes(source.provider) || !["mp4","hls"].includes(source.kind)) throw new PlaybackIssue(400,"ineligible_source","This source type cannot be prepared by an add-on.");
  const candidates=streams.filter(s=>s.kind==="direct").filter(s=>s.format===source.kind);
  if(!candidates.length) throw new PlaybackIssue(404,"no_match","No compatible authorized video was returned by this add-on.");
  const playable=await resolve(source);
  // Never use a provider response as a new playback URL. Compare to the normal
  // authorized resolver and identify a matching existing rendition.
  if(playable.kind!==source.kind)throw new PlaybackIssue(415,"incompatible","The existing video format does not match the provider response.");
  if(candidates.some(s=>s.url===playable.url))return {kind:"direct",playback:source.kind as "mp4"|"hls"};
  const variantIndex=playable.variants.findIndex(v=>candidates.some(s=>s.url===v.url));
  if(variantIndex<0) throw new PlaybackIssue(404,"no_match","The add-on's video does not match an existing authorized rendition.");
  return {kind:"direct",playback:"mp4",variantIndex};
}
