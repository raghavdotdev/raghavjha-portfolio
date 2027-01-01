import "server-only";
import { addonVideoId, type AddonStream } from "./stremio-protocol";
import { lookupApprovedStreamGroups } from "./approved-addon-client";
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

export async function recheckAddonChoice(provider: AddonEntry, target: DiscoveryTarget, lookup: typeof lookupApprovedStreamGroups = lookupApprovedStreamGroups) {
  const [streams] = await lookup(provider, target.grant.identity, [target.grant.approval]);
  return matchingStreams(target, streams);
}
