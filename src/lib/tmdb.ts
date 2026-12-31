import "server-only";
import type { CatalogDetail, CatalogItem, CatalogEpisode, WatchProvider } from "./types";
import { imdbIdentifier } from "./media-identifiers";

const BASE = process.env.TMDB_BASE_URL || "https://api.themoviedb.org/3";

export class TmdbError extends Error { constructor(public status: number, message: string) { super(message); } }

async function get(path: string, params: Record<string, string | undefined> = {}, revalidate = 3600) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const r = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.TMDB_READ_TOKEN}`, Accept: "application/json" },
    next: { revalidate }, signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new TmdbError(r.status, `TMDB answered ${r.status}`);
  return r.json();
}

type Raw = Record<string, unknown> & { id: number };
const year = (d: unknown) => (typeof d === "string" && d.length >= 4 ? Number(d.slice(0, 4)) : null);

export function slim(r: Raw, fallback?: "movie" | "tv"): CatalogItem | null {
  const type = (r.media_type ?? fallback) as string;
  if (type !== "movie" && type !== "tv") return null;
  return {
    tmdb_id: r.id, media_type: type, title: String(r.title ?? r.name ?? "Untitled"),
    year: year(r.release_date ?? r.first_air_date), poster: (r.poster_path as string) ?? null,
    backdrop: (r.backdrop_path as string) ?? null, lang: String(r.original_language ?? ""),
    rating: Number(r.vote_count) > 20 ? Math.round(Number(r.vote_average) * 10) / 10 : null,
    overview: String(r.overview ?? "").slice(0, 400),
  };
}
const list = (raw: Raw[], t?: "movie" | "tv") => raw.map((r) => slim(r, t)).filter((x): x is CatalogItem => !!x);

const REGIONAL = "ta|te|ml|kn|bn|mr|pa|gu";
export const CINEMAS = {
  all: {},
  bollywood: { with_original_language: "hi", with_origin_country: "IN" },
  hollywood: { with_original_language: "en", with_origin_country: "US" },
  regional: { with_original_language: REGIONAL, with_origin_country: "IN" },
} as const;

export const trending = async () => ({ items: list((await get("/trending/all/week")).results), more: false });

export async function discover(o: { type: "movie" | "tv"; cinema: keyof typeof CINEMAS; genre?: string; lang?: string; sort: string; page: number }) {
  const sort = o.sort === "new" ? (o.type === "movie" ? "primary_release_date.desc" : "first_air_date.desc")
    : o.sort === "rated" ? "vote_average.desc" : "popularity.desc";
  const today = new Date().toISOString().slice(0, 10);
  const d = await get(`/discover/${o.type}`, {
    ...CINEMAS[o.cinema], ...(o.lang ? { with_original_language: o.lang } : {}),
    with_genres: o.genre, sort_by: sort, page: String(o.page), include_adult: "false",
    "vote_count.gte": o.sort === "rated" ? "150" : o.sort === "new" ? "3" : undefined,
    [o.type === "movie" ? "primary_release_date.lte" : "first_air_date.lte"]: o.sort === "new" ? today : undefined,
  });
  return { items: list(d.results, o.type), more: d.page < Math.min(d.total_pages, 500) };
}

export async function search(q: string, page: number) {
  const d = await get("/search/multi", { query: q, page: String(page), include_adult: "false" }, 600);
  return { items: list(d.results), more: d.page < d.total_pages };
}

export async function genres(type: "movie" | "tv") {
  return { genres: (await get(`/genre/${type}/list`, {}, 86400 * 7)).genres as { id: number; name: string }[] };
}

export async function detail(type: "movie" | "tv", id: number): Promise<CatalogDetail> {
  const d = await get(`/${type}/${id}`, { append_to_response: "videos,credits,watch/providers,external_ids" }, 86400);
  const videos = (d.videos?.results ?? []) as { site: string; type: string; key: string; official: boolean }[];
  const yt = videos.filter((v) => v.site === "YouTube" && v.type === "Trailer");
  const region = (c: string): WatchProvider[] => {
    const r = d["watch/providers"]?.results?.[c] ?? {};
    const seen = new Set<string>();
    return ([["flatrate", "stream"], ["free", "free"], ["ads", "free"], ["rent", "rent"], ["buy", "buy"]] as const)
      .flatMap(([k, type]) => (r[k] ?? []).map((p: { provider_name: string }) => ({ name: p.provider_name, type })))
      .filter((p) => !seen.has(p.name) && seen.add(p.name)).slice(0, 8);
  };
  const crew = (d.credits?.crew ?? []) as { job: string; name: string }[];
  return {
    ...slim(d, type)!, imdb_id: imdbIdentifier(d.external_ids?.imdb_id ?? d.imdb_id), overview: d.overview ?? "", tagline: d.tagline ?? "",
    seasons: type === "tv" ? (d.seasons ?? []).filter((s: Raw) => Number.isInteger(s.season_number) && Number(s.season_number) >= 0).map((s: Raw) => ({ number: s.season_number, name: String(s.name ?? ""), episodeCount: Number(s.episode_count) || 0 })) : undefined,
    genres: (d.genres ?? []).map((g: { name: string }) => g.name),
    runtime: d.runtime ?? d.episode_run_time?.[0] ?? null,
    cast: (d.credits?.cast ?? []).slice(0, 6).map((c: { name: string }) => c.name),
    director: crew.find((c) => c.job === "Director")?.name ?? d.created_by?.[0]?.name ?? null,
    trailer: (yt.find((v) => v.official) ?? yt[0])?.key ?? null,
    providers: { US: region("US"), IN: region("IN"), link: d["watch/providers"]?.results?.US?.link ?? d["watch/providers"]?.results?.IN?.link ?? null },
  };
}


function slimEpisode(d: Raw): CatalogEpisode {
  return { id: d.id, season: Number(d.season_number), number: Number(d.episode_number), name: String(d.name ?? ""), overview: String(d.overview ?? ""), runtime: typeof d.runtime === "number" ? d.runtime : null, airDate: typeof d.air_date === "string" ? d.air_date : null,
    imdbId: imdbIdentifier((d.external_ids as { imdb_id?: unknown } | undefined)?.imdb_id) };
}
export async function season(id: number, number: number): Promise<{ episodes: CatalogEpisode[] }> {
  const d = await get(`/tv/${id}/season/${number}`);
  return { episodes: (d.episodes ?? []).filter((e: Raw) => e.season_number === number && Number.isInteger(e.episode_number) && Number(e.episode_number) > 0).map(slimEpisode) };
}
export async function episode(id: number, season: number, episode: number): Promise<CatalogEpisode> {
  const d = await get(`/tv/${id}/season/${season}/episode/${episode}`, { append_to_response: "external_ids" });
  if (d.season_number !== season || d.episode_number !== episode) throw new TmdbError(502, "TMDB returned a different episode.");
  return slimEpisode(d);
}
