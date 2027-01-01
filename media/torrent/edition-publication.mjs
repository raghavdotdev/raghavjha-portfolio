/** Metadata-only publication: no peer descriptors or private file pins cross into the database. */
export function editionPublication(item, active=false) {
  if (!item || typeof item.id!=="string" || !/^licensed-[0-9a-f]{64}$/.test(item.id) || !item.identity) throw new Error("Unknown operator-reviewed edition.");
  if (!item.tmdbId && active) throw new Error("A verified TMDB identity is required for title-page discovery.");
  const {id,title,year,license,attribution,identity,tmdbId}=item;
  return {id,title,year,license,attribution,active,tmdb_id:tmdbId,
    media_type:tmdbId ? identity.type==="movie"?"movie":"tv" : null,
    season_number:tmdbId && identity.type==="series"?identity.season:null,
    episode_number:tmdbId && identity.type==="series"?identity.episode:null};
}
