import "server-only";
import { addonVideoId, readApprovedStreams, readUnverifiedCandidates, supportsAddonStreams, type AddonIdentity, type AddonStream, type ApprovedAddonStreams } from "./stremio-protocol";
import { EMBEDDED_ADDON } from "./addon-config";
import type { MediaSource } from "./media-registry";

/** Server-owned configuration only. Never construct this from a browser request. */
export type ApprovedAddonConfig = {
  manifestUrl: string;
  expectedAddonId?: string;
  builtIn?: true;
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
  if (!res.ok || !res.body || res.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    await res.body?.cancel().catch(() => {});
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

/** Resolve only identities and sources authorized by server-side callers. */
export async function lookupApprovedStreams(
  config: ApprovedAddonConfig, identity: AddonIdentity, approval: ApprovedAddonStreams,
  request: typeof fetch = fetch,
): Promise<AddonStream[]> {
  return (await lookupApprovedStreamGroups(config, identity, [approval], request))[0];
}

/** Fetch a provider's response once per identity, applying each independent
 * source grant separately. Never merge grants or return unfiltered responses. */
export async function lookupApprovedStreamGroups(
  config: ApprovedAddonConfig, identity: AddonIdentity, approvals: readonly ApprovedAddonStreams[],
  request: typeof fetch = fetch,
): Promise<AddonStream[][]> {
  const id = addonVideoId(identity);
  const empty = () => approvals.map(() => [] as AddonStream[]);
  if (!id || !approvals.some(a => a.approvedUrls.size || a.approvedTorrents?.size)) return empty();
  const { url, manifest } = await readVerifiedManifest(config, request);
  if (!supportsAddonStreams(manifest, identity.type, id)) return empty();
  const response = await readJson(new URL(`stream/${identity.type}/${id}.json`, url), request);
  return approvals.map(approval => readApprovedStreams(response, approval));
}

/** Discover supported candidates with or without existing grants. Only the
 * approved matches can enter playback; unverified results are metadata-only. */
export async function lookupProviderDiscovery(
  config: ApprovedAddonConfig, identity: AddonIdentity, approvals: readonly ApprovedAddonStreams[],
  request: typeof fetch = fetch,
) {
  const id=addonVideoId(identity);
  const empty=()=>({matches:approvals.map(()=>[] as AddonStream[]),unverified:readUnverifiedCandidates(null,[])});
  if(!id) return empty();
  const {url,manifest}=await readVerifiedManifest(config,request);
  if(!supportsAddonStreams(manifest,identity.type,id)) return empty();
  const response=await readJson(new URL(`stream/${identity.type}/${id}.json`,url),request);
  return {matches:approvals.map(grant=>readApprovedStreams(response,grant)),unverified:readUnverifiedCandidates(response,approvals)};
}

export async function lookupApprovedMovie(config: ApprovedAddonConfig, film: ApprovedMovie, request: typeof fetch = fetch): Promise<MediaSource[]> {
  const streams = await lookupApprovedStreams(config,{type:"movie",imdbId:film.imdbId},{approvedUrls:film.approvedUrls},request);
  return streams.flatMap((source,i)=>source.kind==="direct"?
    [{id:`${film.id}:addon:${i}`,title:film.title,url:source.url,type:source.format}]:[]);
}

/** Validate only the preconfigured manifest, never a viewer-provided URL. */
async function readVerifiedManifest(config: ApprovedAddonConfig, request: typeof fetch) {
  const url = new URL(config.manifestUrl);
  const embedded = config.builtIn === true && config.manifestUrl === EMBEDDED_ADDON.manifestUrl && config.trustedOrigin === EMBEDDED_ADDON.trustedOrigin;
  if (url.protocol !== "https:" || url.origin !== config.trustedOrigin ||
      url.username || url.password || url.search || url.hash ||
      !url.pathname.endsWith("/manifest.json") || (!embedded && !config.expectedAddonId?.trim())) {
    throw new Error("Invalid approved add-on configuration.");
  }
  const manifest = await readJson(url, request);
  if ((!supportsAddonStreams(manifest,"movie") && !supportsAddonStreams(manifest,"series")) ||
      (!embedded && (manifest as { id: string }).id !== config.expectedAddonId)) {
    throw new Error("The approved add-on manifest did not match.");
  }
  return {url,manifest};
}
export async function verifyApprovedAddon(config: ApprovedAddonConfig, request: typeof fetch = fetch): Promise<URL> {
  return (await readVerifiedManifest(config,request)).url;
}
