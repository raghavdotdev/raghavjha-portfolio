// Print only reviewed metadata for the database operator; never peer descriptors.
import { licensedStreamEditions } from "./stream-editions.mjs";
const items = licensedStreamEditions();
if (!items.length) throw new Error("No valid operator-reviewed editions configured.");
console.log(JSON.stringify(items.map(({id,title,year,license,attribution,identity,tmdbId})=>({
  id,title,year,license,attribution,active:false,tmdb_id:tmdbId,
  media_type:tmdbId ? identity.type==="movie"?"movie":"tv" : null,
  season_number:tmdbId && identity.type==="series"?identity.season:null,
  episode_number:tmdbId && identity.type==="series"?identity.episode:null,
})),null,2));
