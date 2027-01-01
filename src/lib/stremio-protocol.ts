import type { MediaSource } from "./media-registry";
import { imdbIdentifier } from "./media-identifiers";

/** Pure protocol compatibility layer. Parsing is separate from source approval. */
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 100 && value.every(s => typeof s === "string" && s.length > 0 && s.length <= 150);
export type AddonContentType = "movie" | "series";
export type AddonIdentity = { type:"movie"; imdbId:string } | { type:"series"; imdbId:string; season:number; episode:number };

export function addonVideoId(identity: AddonIdentity): string | null {
  const imdb = imdbIdentifier(identity.imdbId);
  if (!imdb) return null;
  if (identity.type === "movie") return imdb;
  if (identity.type !== "series" || !Number.isInteger(identity.season) || identity.season < 0 || identity.season > 9999 ||
      !Number.isInteger(identity.episode) || identity.episode < 1 || identity.episode > 9999) return null;
  return `${imdb}:${identity.season}:${identity.episode}`;
}

/** String resources inherit global filters; object resources supply their own.
 * A request's exact video ID must match the applicable optional prefixes. */
export function supportsAddonStreams(manifest: unknown, type: AddonContentType, videoId?: string): boolean {
  if (!record(manifest) || typeof manifest.id !== "string" || !manifest.id.trim() || manifest.id.length > 150 ||
      !strings(manifest.types) || !Array.isArray(manifest.resources) || manifest.resources.length > 100) return false;
  const match = (types: unknown, prefixes: unknown) => {
    if (!strings(types) || !types.includes(type)) return false;
    if (prefixes === undefined) return true;
    if (!strings(prefixes) || !prefixes.length) return false;
    return videoId === undefined ? prefixes.some(p => p.startsWith("tt") || "tt".startsWith(p)) : prefixes.some(p => videoId.startsWith(p));
  };
  return manifest.resources.some(resource => resource === "stream" ? match(manifest.types, manifest.idPrefixes) :
    record(resource) && resource.name === "stream" && match("types" in resource ? resource.types : manifest.types, resource.idPrefixes));
}
export const supportsMovieStreams = (manifest: unknown) => supportsAddonStreams(manifest,"movie");

export type AddonMetadata = {
  name?: string; description?: string; filename?: string; videoSize?: number; videoHash?: string; bingeGroup?: string;
};
export type ApprovedTorrentPin = { catalogueId: string; fileIndex?: number; verifyDeclaredIndex?: boolean };
export type ApprovedAddonStreams = { approvedUrls: ReadonlySet<string>; approvedTorrents?: ReadonlyMap<string, ApprovedTorrentPin> };
export type AddonStream =
  | { kind:"direct"; url:string; format:"mp4"|"hls"; metadata:AddonMetadata }
  | { kind:"torrent"; catalogueId:string; declaredFileIndex?:number; metadata:AddonMetadata };

const plain = (value: unknown, max: number) => typeof value === "string" ?
  value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,max) || undefined : undefined;
function metadata(stream: Record<string,unknown>, hints: Record<string,unknown>): AddonMetadata {
  const name=plain(stream.name,100), description=plain(stream.description,300) ?? plain(stream.title,300);
  const candidate=plain(hints.filename,180);
  const filename=candidate && !/[\\/]/.test(candidate) && candidate !== "." && candidate !== ".." ? candidate : undefined;
  const videoSize=typeof hints.videoSize === "number" && Number.isSafeInteger(hints.videoSize) && hints.videoSize > 0 ? hints.videoSize : undefined;
  const videoHash=typeof hints.videoHash === "string" && /^[a-f0-9]{16}$/i.test(hints.videoHash) ? hints.videoHash.toLowerCase() : undefined;
  const bingeGroup=plain(hints.bingeGroup,100);
  return {name,description,filename,videoSize,videoHash,bingeGroup};
}
const unsupported = ["ytId","externalUrl","nzbUrl","rarUrls","zipUrls","7zipUrls","tgzUrls","tarUrls","servers","fileMustInclude"];
const safeHints = (hints: unknown): hints is Record<string,unknown> => record(hints) &&
  !("proxyHeaders" in hints) && // never relay provider-supplied cookies, headers or credentials
  (!("countryWhitelist" in hints) || (Array.isArray(hints.countryWhitelist) && hints.countryWhitelist.length === 0)) &&
  (!("notWebReady" in hints) || typeof hints.notWebReady === "boolean");

/** Read up to 100 entries, accept only exact already approved URLs or reviewed
 * torrent pins. Never emit an unapproved URL, info hash, tracker, magnet, subtitle
 * URL or proxy header. A declared index may be retained internally for equality
 * verification against the worker-selected file, never to tell the worker what to select.
 */
export function readApprovedStreams(response: unknown, approval: ApprovedAddonStreams): AddonStream[] {
  if (!record(response) || !Array.isArray(response.streams)) return [];
  const seen = new Set<string>();
  const output: AddonStream[] = [];
  for (const stream of response.streams.slice(0,100)) {
    if (!record(stream) || unsupported.some(key=>key in stream) || ("url" in stream) === ("infoHash" in stream)) continue;
    const hints = stream.behaviorHints === undefined ? {} : stream.behaviorHints;
    if (!safeHints(hints)) continue;
    if ("url" in stream) {
      if (typeof stream.url !== "string" || stream.url.length > 2000 || !approval.approvedUrls.has(stream.url) ||
          "fileIdx" in stream || hints.notWebReady === true) continue;
      let url: URL;
      try { url = new URL(stream.url); } catch { continue; }
      if (url.protocol !== "https:" || url.username || url.password || url.hash || seen.has("direct:"+url.href)) continue;
      const pathname=url.pathname.toLowerCase();
      const format=pathname.endsWith(".m3u8")?"hls":pathname.endsWith(".mp4")?"mp4":null;
      if (!format) continue;
      seen.add("direct:"+url.href);
      output.push({kind:"direct",url:stream.url,format,metadata:metadata(stream,hints)});
    } else {
      if (typeof stream.infoHash !== "string" || !/^[a-f0-9]{40}$/i.test(stream.infoHash)) continue;
      const pin=approval.approvedTorrents?.get(stream.infoHash.toLowerCase());
      if (!pin || !/^(?:[a-z0-9-]{1,60}|licensed-[0-9a-f]{64})$/.test(pin.catalogueId)) continue;
      // A provider index is only an assertion; the reviewed worker chooses first.
      if (pin.fileIndex !== undefined && !("fileIdx" in stream)) continue;
      if ("fileIdx" in stream && (!Number.isInteger(stream.fileIdx) || (stream.fileIdx as number)<0 || (stream.fileIdx as number)>999 ||
          (pin.fileIndex !== undefined ? pin.fileIndex !== stream.fileIdx : !pin.verifyDeclaredIndex))) continue;
      const declaredFileIndex = pin.fileIndex === undefined && typeof stream.fileIdx==="number" ? stream.fileIdx : undefined;
      const key="torrent:"+pin.catalogueId+":"+(declaredFileIndex ?? "pinned");
      if (seen.has(key)) continue;
      seen.add(key);
      output.push({kind:"torrent",catalogueId:pin.catalogueId,...(declaredFileIndex===undefined?{}:{declaredFileIndex}),metadata:metadata(stream,hints)});
    }
  }
  return output;
}

/** Metadata-only discovery. A candidate has no playback URL, torrent hash,
 * tracker, filename or raw provider text. Matching grants stay server-side. */
export type UnverifiedCandidate = {kind:"direct"|"torrent";format:"mp4"|"hls"|"torrent";videoSize?:number};
export function readUnverifiedCandidates(response: unknown, approvals: readonly ApprovedAddonStreams[]): UnverifiedCandidate[] {
  if (!record(response) || !Array.isArray(response.streams)) return [];
  const seen = new Set<string>();
  const output: UnverifiedCandidate[] = [];
  for (const stream of response.streams.slice(0,100)) {
    if (!record(stream) || unsupported.some(key=>key in stream) || ("url" in stream) === ("infoHash" in stream)) continue;
    const hints = stream.behaviorHints === undefined ? {} : stream.behaviorHints;
    if (!safeHints(hints)) continue;
    let key:string, kind:UnverifiedCandidate["kind"], format:UnverifiedCandidate["format"];
    if ("url" in stream) {
      if (typeof stream.url !== "string" || stream.url.length > 2000 || "fileIdx" in stream || hints.notWebReady === true) continue;
      let url:URL; try { url=new URL(stream.url); } catch { continue; }
      if (url.protocol!=="https:" || url.username || url.password || url.hash) continue;
      const path=url.pathname.toLowerCase();
      if (path.endsWith(".mp4")) format="mp4";
      else if (path.endsWith(".m3u8")) format="hls";
      else continue;
      key="direct:"+url.href; kind="direct";
    } else {
      if (typeof stream.infoHash!=="string" || !/^[a-f0-9]{40}$/i.test(stream.infoHash)) continue;
      if ("fileIdx" in stream && (!Number.isInteger(stream.fileIdx) || (stream.fileIdx as number)<0 || (stream.fileIdx as number)>999)) continue;
      key="torrent:"+stream.infoHash.toLowerCase()+":"+String(stream.fileIdx??"unknown"); kind="torrent"; format="torrent";
    }
    if (seen.has(key)) continue;
    seen.add(key);
    if (approvals.some(grant=>readApprovedStreams({streams:[stream]},grant).length>0)) continue;
    const {videoSize}=metadata(stream,hints);
    output.push({kind,format,...(videoSize===undefined?{}:{videoSize})});
  }
  return output;
}

/** Legacy direct-video API preserved for existing callers. */
export function readApprovedMovieStreams(response: unknown, approvedUrls: ReadonlySet<string>, film:{id:string;title:string}): MediaSource[] {
  return readApprovedStreams(response,{approvedUrls}).flatMap((stream,i)=>stream.kind === "direct" ?
    [{id:`${film.id}:addon:${i}`,title:film.title,url:stream.url,type:stream.format}] : []);
}
