import type { Source } from "./types";

export type MediaIdentifier = { namespace: "tmdb"; type: "movie" | "tv"; id: number };
export function parseMediaIdentifier(type: unknown, id: unknown): MediaIdentifier | null {
  if (type !== "movie" && type !== "tv") return null;
  if (typeof id !== "string" || !/^[1-9][0-9]{0,9}$/.test(id)) return null;
  const n = Number(id);
  return Number.isSafeInteger(n) && n <= 2_147_483_647 ? { namespace: "tmdb", type, id: n } : null;
}
export function imdbIdentifier(value: unknown): string | null {
  return typeof value === "string" && /^tt[0-9]{7,12}$/.test(value) ? value : null;
}

export type EpisodeIdentifier = { namespace: "tmdb"; type: "episode"; seriesId: number; season: number; episode: number };
const ordinal = (value: unknown, min: number) => typeof value === "string" && /^(0|[1-9][0-9]{0,3})$/.test(value) && Number(value) >= min ? Number(value) : null;
export function parseEpisodeIdentifier(id: unknown, season: unknown, episode: unknown): EpisodeIdentifier | null {
  const series = parseMediaIdentifier("tv", id);
  const s = ordinal(season, 0), e = ordinal(episode, 1);
  return series && s !== null && e !== null ? { namespace: "tmdb", type: "episode", seriesId: series.id, season: s, episode: e } : null;
}

export type AvailabilityRow = Pick<Source,
  "id" | "room_id" | "tmdb_id" | "media_type" | "title" | "status" | "provider" | "kind" | "renditions" | "duration_s" | "season_number" | "episode_number"
> & { rights_confirmed: boolean };

/** Input must come from the authenticated user's room query. Do not return URLs,
 * storage references, signing tokens, or provider credentials from this function.
 */
export type CatalogueIdentity = MediaIdentifier | EpisodeIdentifier;
export function matchesIdentity(row: Pick<Source, "tmdb_id" | "media_type" | "season_number" | "episode_number">, media: CatalogueIdentity) {
  return media.type === "episode"
    ? row.tmdb_id === media.seriesId && row.media_type === "tv" && row.season_number === media.season && row.episode_number === media.episode
    : row.tmdb_id === media.id && row.media_type === media.type && row.season_number == null && row.episode_number == null;
}
export function availableSources(rows: AvailabilityRow[], media: CatalogueIdentity, roomId: string) {
  return rows.filter(row => matchesIdentity(row, media) &&
    row.status === "ready" && row.rights_confirmed === true &&
    (row.room_id === null || row.room_id === roomId))
    .sort((a, b) => Number(b.provider === "managed") - Number(a.provider === "managed") ||
      Number(b.room_id === roomId) - Number(a.room_id === roomId) || a.id.localeCompare(b.id))
    .map(row => ({
      id: row.id, title: row.title, provider: row.provider, format: row.kind,
      scope: row.room_id === null ? "library" : "room",
      durationSeconds: row.duration_s,
      qualities: [...new Set(row.renditions.map(r => r.height).filter(h => Number.isInteger(h) && h > 0))].sort((a, b) => a - b),
    }));
}

