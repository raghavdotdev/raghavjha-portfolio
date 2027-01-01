"use client";
import { Clapperboard, Play, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useData } from "@/lib/data-usage";
import { runtime } from "@/lib/format";
import { matchesIdentity } from "@/lib/media-identifiers";
import type { CatalogDetail, CatalogEpisode, WatchProvider } from "@/lib/types";
import { backdrop, NoCatalogue, poster, sourceFor, useTmdb, WatchlistButton } from "./cards";
import { useRoom } from "./room-provider";
import { ProviderSources } from "./provider-sources";
import { useBase, useFeatures } from "./shell";
import { Button, Dialog } from "./ui";
import { btn } from "./ui-classes";

const VERB = { stream: "Stream", free: "Free", rent: "Rent", buy: "Buy" };
export function TitlePage({ type, id }: { type: "movie" | "tv"; id: string }) {
  const { tmdb, admin } = useFeatures();
  const { sources } = useRoom();
  const base = useBase();
  const low = useData().lowData;
  const { data: d, error, retry } = useTmdb<CatalogDetail>(tmdb ? `detail?type=${type}&id=${encodeURIComponent(id)}` : null);
  const [trailer, setTrailer] = useState(false);
  if (!tmdb) return <div className="pt-10"><NoCatalogue /></div>;
  if (error) return <div className="grid min-h-[60dvh] place-items-center text-center"><div><p className="mb-4 text-lg text-ash">{error}</p><Button tone="quiet" onClick={retry}>Try again</Button></div></div>;
  if (!d) return <div className="pt-10" role="status" aria-label="Loading"><div className="skeleton h-[45dvh] rounded-3xl" /><div className="skeleton mt-6 h-12 w-1/2 rounded-xl" /></div>;
  const found = sourceFor(sources, d);
  const playable = found?.status === "ready" ? found : undefined;
  const both = d.providers.US.filter((p) => p.type === "stream" && d.providers.IN.some((q) => q.name === p.name && q.type === "stream"));
  return (
    <article>
      <div className="relative -mx-4 -mt-20 min-h-[56dvh] overflow-hidden bg-plum sm:-mx-8">
        {d.backdrop && <div className="absolute inset-0 bg-cover bg-top opacity-75" style={{ backgroundImage: `url(${backdrop(d.backdrop, low)})` }} />}
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/60 to-ink/20" />
        <div className="relative flex min-h-[56dvh] items-end gap-7 px-4 pb-6 pt-28 sm:px-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {d.poster && <img src={poster(d.poster, low)} alt="" className="hidden w-44 rounded-2xl shadow-2xl sm:block" />}
          <div><h1 className="max-w-3xl text-5xl leading-none sm:text-6xl">{d.title}</h1>{d.tagline && <p className="mt-3 text-lg italic text-blush/85">{d.tagline}</p>}
            <p className="mt-4 text-ash">{[d.year, runtime((d.runtime ?? 0) * 60), d.genres.slice(0, 3).join(", "), d.rating && `${d.rating.toFixed(1)} on TMDB`].filter(Boolean).join("  ·  ")}</p></div>
        </div>
      </div>
      <div className="mt-4 grid gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <div className="flex flex-wrap gap-3">
            {playable && <Link href={`${base}/film/${playable.id}`} className={btn("primary", "px-7")}><Play size={18} fill="currentColor" />Ready to play</Link>}
            <WatchlistButton item={d} />
            {d.trailer && <Button tone="quiet" onClick={() => setTrailer(true)}><Clapperboard size={18} />Trailer</Button>}
          </div>
          {d.media_type === "movie" && <ProviderSources key={d.tmdb_id} tmdb={d.tmdb_id} />}
          <p className="mt-6 max-w-prose text-lg leading-relaxed">{d.overview || "No description yet."}</p>
          {d.media_type === "tv" && !!d.seasons?.length && <EpisodeBrowser key={d.tmdb_id} title={d} />}
          <dl className="mt-6 space-y-2 text-ash">{d.director && <div><dt className="inline">By </dt><dd className="inline text-cream">{d.director}</dd></div>}{d.cast.length > 0 && <div><dt className="inline">With </dt><dd className="inline text-cream">{d.cast.join(", ")}</dd></div>}</dl>
        </div>
        <aside className="glass h-fit rounded-3xl p-6">
          {playable ? <><h2 className="text-xl">In your room</h2><p className="mt-1 text-ash">This one plays here, in sync.</p></> : <>
            <h2 className="text-xl">Catalogue only</h2>
            <p className="mt-1 text-ash">No ready copy is in your room yet. Find provider sources or add a copy you may share.</p>
            {d.media_type === "movie" && <Link href={`${base}/add?title=${encodeURIComponent(d.title)}&year=${d.year ?? ""}&tmdb=${d.tmdb_id}&type=movie&open=1`} className={btn("quiet", "mt-4")}>Find open copies</Link>}
            <Link href={`${base}/add?title=${encodeURIComponent(d.title)}&year=${d.year ?? ""}&tmdb=${d.tmdb_id}&type=${d.media_type}`} className={btn("quiet", "mt-4")}><Plus size={17} />Add our own copy</Link>
          </>}
          {admin && d.media_type === "movie" && <Link href={`${base}/sources?tmdb=${d.tmdb_id}`} className={btn("ghost", "-ml-3 mt-2")}>{found?.provider === "managed" ? "Change its video links" : "Link a video to this film"}</Link>}
          <h3 className="mb-2 mt-7 text-lg">Where it is streaming</h3>
          {both.length > 0 && <p className="mb-3 text-rose">You could both use {both.map((p) => p.name).join(" or ")}.</p>}
          <Providers where="United States" list={d.providers.US} /><Providers where="India" list={d.providers.IN} />
          <p className="mt-3 text-xs text-smoke">Availability by JustWatch.{d.providers.link && <> <a href={d.providers.link} target="_blank" rel="noreferrer" className="underline hover:text-ash">See details</a></>}</p>
        </aside>
      </div>
      <Dialog open={trailer} onClose={() => setTrailer(false)} title={`${d.title}: trailer`} wide>
        {/* Loads only after a tap, and never starts by itself on a phone. */}
        <iframe title="Trailer" className="aspect-video w-full rounded-2xl" src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(d.trailer ?? "")}?rel=0`} allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen />
        <p className="mt-3 text-sm text-ash">Plays from YouTube. Expect 15 to 40 MB, which our data counter cannot see.</p>
      </Dialog>
    </article>
  );
}
function Providers({ where, list }: { where: string; list: WatchProvider[] }) {
  return <p className="border-t border-blush/8 py-2.5 text-sm"><span className="block text-ash">{where}</span>{list.length ? list.map((p) => `${p.name} (${VERB[p.type].toLowerCase()})`).join(", ") : "Not listed"}</p>;
}


function EpisodeBrowser({ title }: { title: CatalogDetail }) {
  const { sources } = useRoom();
  const base = useBase();
  const seasons = title.seasons ?? [];
  const [season, setSeason] = useState(seasons.find(s => s.number === 1)?.number ?? seasons[0].number);
  const [selected, setSelected] = useState<number | null>(null);
  const { data, error, loading, retry } = useTmdb<{ episodes: CatalogEpisode[] }>(`season?id=${title.tmdb_id}&season=${season}`);
  const detail = useTmdb<CatalogEpisode>(selected === null ? null : `episode?id=${title.tmdb_id}&season=${season}&episode=${selected}`);
  return <section className="mt-8 space-y-3">
    <h2 className="text-2xl">Episodes</h2>
    <label className="block text-ash">Season <select className="ml-2 rounded-lg border border-blush/20 bg-ink p-2 text-cream" value={season} onChange={e => { setSeason(Number(e.target.value)); setSelected(null); }}>
      {seasons.map(s => <option key={s.number} value={s.number}>{s.name || `Season ${s.number}`}</option>)}
    </select></label>
    {loading && <p role="status">Loading episodes…</p>}
    {error && <p>{error} <Button tone="quiet" onClick={retry}>Retry</Button></p>}
    {data?.episodes.map(e => <div key={e.id} className="glass rounded-xl p-3">
      <button className="w-full text-left" aria-expanded={selected === e.number} onClick={() => setSelected(selected === e.number ? null : e.number)}>{e.number}. {e.name} {e.runtime ? <span className="text-ash">· {e.runtime} min</span> : null}</button>
      {selected === e.number && <div className="mt-2 text-sm text-ash"><p>{detail.data?.overview || e.overview || "No description yet."}</p>
        {e.airDate && <p>{e.airDate}</p>}{detail.data?.imdbId && <p>IMDb: {detail.data.imdbId}</p>}
        {detail.error && <p>{detail.error} <Button tone="quiet" onClick={detail.retry}>Retry</Button></p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {sources.filter(s => s.status === "ready" && matchesIdentity(s,{namespace:"tmdb",type:"episode",seriesId:title.tmdb_id,season,episode:e.number})).map(s => <Link key={s.id} href={`${base}/film/${s.id}`} className={btn("primary")}><Play size={16} />{s.title}</Link>)}
          <Link href={`${base}/add?type=tv&tmdb=${title.tmdb_id}&season=${season}&episode=${e.number}&title=${encodeURIComponent((title.title+" · S"+season+" E"+e.number+" · "+e.name).slice(0,200))}`} className={btn("quiet")}><Plus size={16} />Add authorized episode copy</Link>
        </div>
        <ProviderSources key={`${title.tmdb_id}:${season}:${e.number}`} tmdb={title.tmdb_id} season={season} episode={e.number} />
      </div>}
    </div>)}
    {data?.episodes.length === 0 && <p>No episodes listed.</p>}
  </section>;
}
