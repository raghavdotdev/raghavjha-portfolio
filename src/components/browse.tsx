"use client";
import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { totalUsed, useData } from "@/lib/data-usage";
import { watchEstimate } from "@/lib/quality";
import { bytes } from "@/lib/format";
import type { CatalogItem } from "@/lib/types";
import { CatalogCard, FilmCard, NoCatalogue, poster, PosterSkeletons, useTmdb } from "./cards";
import { useRoom } from "./room-provider";
import { useBase, useFeatures } from "./shell";
import { Button } from "./ui";

type List = { items: CatalogItem[]; more: boolean };
const CINEMAS = [["all", "Everything"], ["bollywood", "Bollywood"], ["hollywood", "Hollywood"], ["regional", "Regional Indian"]] as const;
const LANGS = [["", "Any language"], ["hi", "Hindi"], ["en", "English"], ["ta", "Tamil"], ["te", "Telugu"], ["ml", "Malayalam"], ["kn", "Kannada"], ["bn", "Bengali"], ["mr", "Marathi"], ["pa", "Punjabi"], ["gu", "Gujarati"], ["ko", "Korean"], ["ja", "Japanese"], ["fr", "French"], ["es", "Spanish"]];

export function Browse() {
  const { tmdb } = useFeatures();
  const { sources } = useRoom();
  const data = useData();
  const [view, setView] = useState<"catalogue" | "ready">("catalogue");
  const [within, setWithin] = useState(false);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [cinema, setCinema] = useState<string>("all");
  const [type, setType] = useState<"movie" | "tv">("movie");
  const [genre, setGenre] = useState("");
  const [lang, setLang] = useState("");
  const [sort, setSort] = useState("popular");
  const filters = `type=${type}&cinema=${cinema}&sort=${sort}${genre ? `&genre=${genre}` : ""}${lang ? `&lang=${lang}` : ""}`;
  const genres = useTmdb<{ genres: { id: number; name: string }[] }>(tmdb && view === "catalogue" ? `genres?type=${type}` : null);
  const budgetLeft = Math.max(0, data.budgetMB * 1e6 - totalUsed(data));
  const ready = sources.filter((s) => s.status === "ready");
  const matching = ready.filter((s) => s.title.toLowerCase().includes(query.toLowerCase()));
  const local = query ? matching : [];
  const visible = within ? matching.filter((s) => {
    const e = watchEstimate(s, data.lowData ? 360 : 1080);
    return e !== null && e.bytes <= budgetLeft;
  }) : matching;
  const chip = (on: boolean) => `min-h-11 shrink-0 rounded-full px-5 transition-colors ${on ? "bg-rose font-semibold text-ink" : "bg-blush/10 text-cream hover:bg-blush/20"}`;
  return (
    <div className="pt-6">
      <h1 className="text-5xl">Browse</h1>
      <div className="mt-5 flex flex-wrap gap-2" aria-label="Browse collection">
        <button className={chip(view === "catalogue")} aria-pressed={view === "catalogue"} onClick={() => setView("catalogue")}>Full catalogue</button>
        <button className={chip(view === "ready")} aria-pressed={view === "ready"} onClick={() => setView("ready")}>Watch now ({ready.length})</button>
      </div>
      <SearchBox text={text} setText={setText} submit={setQuery} enabled={tmdb && view === "catalogue"} />
      {view === "ready" ? <section className="mt-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl">Ready to play</h2>
          <label className="flex items-center gap-2 text-sm text-ash"><input type="checkbox" checked={within} onChange={(e) => setWithin(e.target.checked)} className="size-5 accent-rose" />Fits my remaining {bytes(budgetLeft)}</label>
        </div>
        {within && <p className="mb-3 text-sm text-ash">Based on known video estimates and your {data.lowData ? "low-data" : "standard"} setting. Voice, buffering and unknown sizes are not included.</p>}
        {visible.length ? <div className="flex flex-wrap gap-5">{visible.map((s) => <FilmCard key={s.id} s={s} />)}</div> : <p className="text-ash">No playable titles match {within ? "your remaining budget and search." : "your search."}</p>}
        </section> : <>
      {local.length > 0 && <section className="mt-8"><h2 className="mb-3 text-2xl">Ready to play</h2><div className="flex flex-wrap gap-5">{local.map((s) => <FilmCard key={s.id} s={s} />)}</div></section>}
      {!tmdb ? <div className="mt-8"><NoCatalogue />{!query && <div className="mt-10 flex flex-wrap gap-5">{sources.map((s) => <FilmCard key={s.id} s={s} />)}</div>}</div> : query ? (
        <section className="mt-8"><h2 className="mb-4 text-2xl">Results for “{query}”</h2><Grid key={query} path={`search?q=${encodeURIComponent(query)}`} empty="Nothing in the catalogue by that name." /></section>
      ) : <>
        <div className="rail -mx-4 mt-6 gap-2 px-4 sm:-mx-8 sm:px-8">{CINEMAS.map(([v, l]) => <button key={v} aria-pressed={cinema === v} onClick={() => { setCinema(v); setLang(""); }} className={chip(cinema === v)}>{l}</button>)}</div>
        <div className="mb-7 mt-1 grid grid-cols-2 gap-2 sm:flex">
          <Select label="Type" value={type} onChange={(v) => { setType(v as "movie" | "tv"); setGenre(""); }} options={[["movie", "Films"], ["tv", "Series"]]} />
          <Select label="Genre" value={genre} onChange={setGenre} options={[["", "Any genre"], ...(genres.data?.genres ?? []).map((g) => [String(g.id), g.name])]} />
          <Select label="Language" value={lang} onChange={setLang} options={LANGS} />
          <Select label="Order" value={sort} onChange={setSort} options={[["popular", "Popular"], ["rated", "Best rated"], ["new", "Newest"]]} />
        </div>
        <Grid key={filters} path={`discover?${filters}`} empty="Nothing matches all of those. Try removing one." />
      </>}
      </>}
      {tmdb && view === "catalogue" && <p className="mt-12 text-sm text-smoke">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>}
    </div>
  );
}
function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: (readonly string[])[] }) {
  return <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="field min-h-11 rounded-full py-2 sm:w-auto">{options.map(([v, l]) => <option key={v} value={v} className="bg-plum">{l}</option>)}</select>;
}
function Grid({ path, empty }: { path: string; empty: string }) {
  const [pages, setPages] = useState(1);
  return <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 sm:gap-x-5 md:grid-cols-5 lg:grid-cols-6">{Array.from({ length: pages }, (_, i) => <Page key={i} path={`${path}&page=${i + 1}`} last={i === pages - 1} onMore={() => setPages((p) => p + 1)} empty={i === 0 ? empty : ""} />)}</div>;
}
function Page({ path, last, onMore, empty }: { path: string; last: boolean; onMore: () => void; empty: string }) {
  const { data, error, loading, retry } = useTmdb<List>(path);
  if (loading) return <PosterSkeletons />;
  if (error) return <div className="col-span-full"><p className="mb-3 text-ash">{error}</p><Button tone="quiet" onClick={retry}>Try again</Button></div>;
  return <>{data!.items.map((i) => <CatalogCard key={`${i.media_type}${i.tmdb_id}`} item={i} />)}{!data!.items.length && empty && <p className="col-span-full text-ash">{empty}</p>}{last && data!.more && <div className="col-span-full pt-2 text-center"><Button tone="quiet" onClick={onMore}>Show more</Button></div>}</>;
}

function SearchBox({ text, setText, submit, enabled }: { text: string; setText: (v: string) => void; submit: (v: string) => void; enabled: boolean }) {
  const router = useRouter();
  const base = useBase();
  const low = useData().lowData;
  const { sources } = useRoom();
  const [asked, setAsked] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { const t = setTimeout(() => setAsked(text.trim().length > 1 ? text.trim() : ""), low ? 450 : 250); return () => clearTimeout(t); }, [text, low]);
  const { data } = useTmdb<List>(enabled && asked ? `search?q=${encodeURIComponent(asked)}&page=1` : null);
  const options = useMemo(() => {
    const t = asked.toLowerCase();
    if (!t) return [];
    const ready = sources.filter((s) => s.status === "ready" && s.title.toLowerCase().includes(t)).slice(0, 3).map((s) => ({ key: s.id, title: s.title, sub: "Ready to play", href: `${base}/film/${s.id}`, img: s.still }));
    return [...ready, ...(data?.items ?? []).slice(0, 6).map((i) => ({ key: i.media_type + i.tmdb_id, title: i.title, sub: [i.year, i.media_type === "tv" ? "Series" : "Film"].filter(Boolean).join(", "), href: `${base}/title/${i.media_type}/${i.tmdb_id}`, img: i.poster && poster(i.poster, true) }))];
  }, [asked, data, sources, base]);
  const shown = open && options.length > 0;
  return (
    <form ref={box} role="search" className="relative mt-6 max-w-2xl" onSubmit={(e) => { e.preventDefault(); if (shown && options[at]) router.push(options[at].href); else { submit(text.trim()); setOpen(false); } }}
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) setOpen(false); }}>
      <Search size={20} className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-ash" />
      <input value={text} onChange={(e) => { setText(e.target.value); setOpen(true); setAt(-1); if (!e.target.value) submit(""); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((a) => { const n = options.length; return n ? (a + (e.key === "ArrowDown" ? 1 : -1) + n + (a < 0 && e.key === "ArrowUp" ? 1 : 0)) % n : -1; }); } if (e.key === "Escape") setOpen(false); }}
        role="combobox" aria-expanded={shown} aria-controls="suggestions" aria-activedescendant={at >= 0 ? `sug-${at}` : undefined} aria-autocomplete="list" aria-label="Search films and series" placeholder="Search films and series" enterKeyHint="search" autoComplete="off" className="field h-14 rounded-full px-14 text-lg" />
      {text && <button type="button" aria-label="Clear search" onClick={() => { setText(""); submit(""); }} className="absolute right-2 top-1/2 grid size-11 -translate-y-1/2 place-items-center text-ash hover:text-cream"><X size={18} /></button>}
      {shown && (
        <ul id="suggestions" role="listbox" className="absolute inset-x-0 top-16 z-20 overflow-hidden rounded-3xl border border-blush/10 bg-plum p-2 shadow-2xl">
          {options.map((o, i) => (
            <li key={o.key} id={`sug-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); router.push(o.href); }} className={`flex cursor-pointer items-center gap-4 rounded-2xl p-2 ${i === at ? "bg-blush/12" : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {o.img ? <img src={o.img} alt="" width={40} height={56} className="h-14 w-10 rounded-md object-cover" /> : <span className="h-14 w-10 rounded-md bg-wine" />}
              <span className="min-w-0"><span className="block truncate">{o.title}</span><span className={`text-sm ${o.sub === "Ready to play" ? "text-emerald-300" : "text-ash"}`}>{o.sub}</span></span>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
