import "server-only";
import { createHash } from "node:crypto";
import { addonVideoId, type AddonIdentity, type AddonStream } from "./stremio-protocol";
import { lookupApprovedStreamGroups, lookupProviderDiscovery } from "./approved-addon-client";
import type { AddonEntry } from "./addon-config";
import type { AddonSourceGrant } from "./addon-authorization-policy";
import type { SourceRow } from "./providers";
import { matchesIdentity, type CatalogueIdentity } from "./media-identifiers";

export type DiscoveryTarget = { row: SourceRow; grant: AddonSourceGrant; editionId?: string };
export function eligibleForDiscovery(row: SourceRow, media: CatalogueIdentity, room: string) {
  return row.status === "ready" && row.rights_confirmed === true &&
    (row.room_id === null || row.room_id === room) && matchesIdentity(row, media);
}
export function activeRoomProviders(configured: AddonEntry[], registered: string[]) {
  const ids = new Set(registered);
  return configured.filter(a => a.builtIn || ids.has(a.id));
}

function matchingStreams(target: DiscoveryTarget, streams: AddonStream[]) {
  return streams.filter(s => target.row.provider === "reviewed_torrent"
    ? s.kind === "torrent" && s.catalogueId === target.row.ref
    : s.kind === "direct" && s.format === target.row.kind);
}

/** Each choice is a provider + source (or independently published edition).
 * A choice is not a URL, torrent descriptor or remote response index. */
export async function discoverAddonChoices(
  providers: AddonEntry[], targets: DiscoveryTarget[],
  lookup: typeof lookupApprovedStreamGroups = lookupApprovedStreamGroups,
) {
  const groups = new Map<string, DiscoveryTarget[]>();
  for (const target of targets) {
    const id = addonVideoId(target.grant.identity);
    if (!id) continue;
    const key = target.grant.identity.type + ":" + id;
    const group = groups.get(key) ?? [];
    group.push(target); groups.set(key, group);
  }
  const results = await Promise.all(providers.map(async provider => {
    const runs = await Promise.allSettled([...groups.values()].map(async group => {
      const streams = await lookup(provider, group[0].grant.identity, group.map(t => t.grant.approval));
      return group.flatMap((target, i) => {
        const matches = matchingStreams(target, streams[i] ?? []);
        if (!matches.length) return [];
        return [{
          addon: provider.id, providerName: provider.name,
          ...(target.editionId ? { editionId: target.editionId } : { sourceId: target.row.id }),
          title: target.row.title, kind: matches[0].kind, format: target.row.kind,
          matches: matches.length,
          qualities: [...new Set(target.row.renditions.map(r => r.height).filter(h => h > 0))].sort((a,b) => a-b),
        }];
      });
    }));
    return {
      choices: runs.flatMap(r => r.status === "fulfilled" ? r.value : []),
      failed: runs.some(r => r.status === "rejected") ? [provider.name] : [],
    };
  }));
  return { choices: results.flatMap(r => r.choices), failedProviders: results.flatMap(r => r.failed) };
}

/** Stable selection identifier, not an authorization credential. It binds the
 * exact eligible descriptor to its provider and source. A published edition
 * uses its edition ref so it remains stable when materialized for a room. */
export function addonChoiceId(provider: AddonEntry, target: DiscoveryTarget, stream: AddonStream): string {
  const binding=target.row.provider==="reviewed_torrent"
    ? ["edition",target.row.ref,target.row.room_id] : ["source",target.row.id,target.row.room_id];
  const descriptor=stream.kind==="direct"
    ? ["direct",stream.format,stream.url] : ["torrent",stream.catalogueId,stream.declaredFileIndex??null];
  return createHash("sha256").update(JSON.stringify([provider.id,addonVideoId(target.grant.identity),binding,descriptor])).digest("hex");
}

/** Reorderings don't alter IDs. Legacy clients without IDs may only select a
 * single unambiguous match. Never silently fall back to a different stream. */
export function selectAddonMatch(provider: AddonEntry, target: DiscoveryTarget, streams: AddonStream[], choiceId?: string) {
  if (!choiceId) return streams.length===1 ? streams[0] : undefined;
  return streams.find(stream=>addonChoiceId(provider,target,stream)===choiceId);
}

function individualChoices(provider: AddonEntry, target: DiscoveryTarget, streams: AddonStream[]) {
  return matchingStreams(target,streams).map(stream=>{
    const quality=stream.kind==="direct"?target.row.renditions.find(r=>r.ref===stream.url)?.height:undefined;
    const videoSize=stream.metadata.videoSize;
    return {addon:provider.id,providerName:provider.name,choiceId:addonChoiceId(provider,target,stream),
      ...(target.editionId?{editionId:target.editionId}:{sourceId:target.row.id}),
      title:target.row.title,kind:stream.kind,format:target.row.kind,matches:1,
      qualities:quality && quality>0?[quality]:[],...(videoSize===undefined?{}:{videoSize})};
  });
}

/** Title-first discovery: the same verified provider response yields approved
 * choices and non-playable, metadata-only candidates, even with no room sources. */
export async function discoverTitleAddonChoices(
  providers: AddonEntry[], identity: AddonIdentity|null, targets: DiscoveryTarget[],
  lookup: typeof lookupProviderDiscovery = lookupProviderDiscovery,
) {
  if (!identity) return {choices:[],unverified:[],failedProviders:[]};
  const matching=targets.filter(t=>t.grant.identity.type===identity.type &&
    addonVideoId(t.grant.identity)===addonVideoId(identity));
  const results=await Promise.allSettled(providers.map(async provider=>{
    const data=await lookup(provider,identity,matching.map(t=>t.grant.approval));
    return {
      choices: matching.flatMap((target,i)=>individualChoices(provider,target,data.matches[i]??[])),
      unverified: data.unverified.map(c=>({...c,providerName:provider.name,addon:provider.id})),
    };
  }));
  return {
    choices:results.flatMap(r=>r.status==="fulfilled"?r.value.choices:[]),
    unverified:results.flatMap(r=>r.status==="fulfilled"?r.value.unverified:[]),
    failedProviders:results.flatMap((r,i)=>r.status==="rejected"?[providers[i].name]:[]),
  };
}

export async function recheckAddonChoice(provider: AddonEntry, target: DiscoveryTarget, lookup: typeof lookupApprovedStreamGroups = lookupApprovedStreamGroups) {
  const [streams] = await lookup(provider, target.grant.identity, [target.grant.approval]);
  return matchingStreams(target, streams);
}
