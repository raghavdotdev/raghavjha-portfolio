"use client";
import { Check, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useData } from "@/lib/data-usage";
import { bytes, runtime } from "@/lib/format";
import { estimateBytes, pickUnder } from "@/lib/quality";
import { supabase } from "@/lib/supabase/client";
import type { CatalogItem, HistoryItem, Source } from "@/lib/types";
import { useRoom } from "./room-provider";
import { useBase } from "./shell";

const TMDB_IMG = "https://image.tmdb.org/t/p";
export const poster = (p: string, low: boolean) => `${TMDB_IMG}/${low ? "w185" : "w342"}${p}`;
export const backdrop = (p: string, low: boolean) => `${TMDB_IMG}/${low ? "w300" : "w1280"}${p}`;

/** The room's video for a TMDB title. One an administrator linked wins over the built-in library. */
export function sourceFor(sources: Source[], t: { tmdb_id: number | null; media_type: string | null }) {
  const all = t.tmdb_id ? sources.filter((s) => s.tmdb_id === t.tmdb_id && s.media_type === t.media_type) : [];
  return all.find((s) => s.provider === "managed") ?? all.find((s) => s.status === "ready") ?? all[0];
}

/** Bytes for this film at a quality cap, or null when the source has not told us its bitrate. */
export function estimate(s: Source, cap: number) {
  const r = pickUnder(s.renditions, cap);
  if (!r) return null;
  const size = r.bytes ?? (s.duration_s ? estimateBytes(r.kbps, s.duration_s) : null);
  return size ? { height: r.height, bytes: size } : null;
}
export function DataLine({ s }: { s: Source }) {
  const low = useData().lowData;
  if (s.provider === "local") return <>No data used</>;
  const e = estimate(s, low ? 360 : 1080);
  return <>{e ? `${bytes(e.bytes)} at ${e.height}p` : "Size unknown"}</>;
}

export function FilmCard({ s, history }: { s: Source; history?: HistoryItem }) {
  const base = useBase();
  const pct = history?.duration ? (history.position / history.duration) * 100 : 0;
  return (
    <Link href={`${base}/film/${s.id}`} prefetch={false} className="group block w-[min(78vw,20rem)]">
      <div className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-gradient-to-br from-wine to-plum">
        {/* eslint-disable-next-line @next/next/no-img-element -- already sized and compressed; skips the paid optimizer */}
        {s.still ? <img src={s.still} alt="" loading="lazy" decoding="async" className="size-full object-cover opacity-85 transition duration-700 group-hover:scale-[1.04] group-hover:opacity-100" /> :
          <span aria-hidden className="absolute -right-3 bottom-0 font-title text-[8rem] leading-none text-blush/10">{s.title.slice(0, 1)}</span>}
        <div className="absolute inset-0 bg-gradient-to-t from-ink/95 via-ink/25 to-transparent" />
        <div className="absolute inset-x-4 bottom-3.5">
          <h3 className="text-xl leading-tight">{s.title}</h3>
          <p className="mt-1 text-sm text-ash">{[s.year, runtime(s.duration_s)].filter(Boolean).join(", ")}</p>
        </div>
        {pct > 1 && <span className="absolute inset-x-0 bottom-0 h-1 bg-blush/20"><i className="block h-full bg-rose" style={{ width: `${pct}%` }} /></span>}
      </div>
      <p className="mt-2 flex items-center justify-between text-sm text-ash">
        {s.status === "ready" ? <><span className="flex items-center gap-1.5 text-emerald-300"><i className="size-1.5 rounded-full bg-emerald-400" />Ready to play</span><span><DataLine s={s} /></span></> :
          <span className={s.status === "failed" ? "text-rose" : ""}>{s.status === "failed" ? "Conversion failed" : s.status === "uploading" ? "Upload not finished" : "Converting"}</span>}
      </p>
    </Link>
  );
}

export function CatalogCard({ item }: { item: CatalogItem }) {
  const base = useBase();
  const { sources } = useRoom();
  const low = useData().lowData;
  const playable = sourceFor(sources, item)?.status === "ready";
  return (
    <Link href={`${base}/title/${item.media_type}/${item.tmdb_id}`} prefetch={false} className="group block">
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-plum">
        {/* eslint-disable-next-line @next/next/no-img-element -- TMDB's CDN already serves exact sizes */}
        {item.poster ? <img src={poster(item.poster, low)} alt="" loading="lazy" decoding="async" className="size-full object-cover transition duration-700 group-hover:scale-[1.04]" /> :
          <span aria-hidden className="grid size-full place-items-center p-3 text-center font-title text-lg text-ash">{item.title}</span>}
        {item.rating && <span className="absolute right-2 top-2 rounded-full bg-ink/80 px-2 py-0.5 text-xs tabular-nums">{item.rating.toFixed(1)}</span>}
      </div>
      <h3 className="mt-2 line-clamp-2 font-sans text-[0.95rem] font-medium leading-snug">{item.title}</h3>
      <p className="text-sm">{playable ? <span className="text-emerald-300">Ready to play</span> : <span className="text-smoke">{[item.year, "catalogue only"].filter(Boolean).join(", ")}</span>}</p>
    </Link>
  );
}
export function PosterSkeletons({ n = 12 }: { n?: number }) {
  return <>{Array.from({ length: n }, (_, i) => <div key={i}><div className="skeleton aspect-[2/3] rounded-xl" /><div className="skeleton mt-2 h-4 w-3/4 rounded" /></div>)}</>;
}

export function Row({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return <section className="mt-12"><h2 className="text-2xl sm:text-[1.7rem]">{title}</h2>{note && <p className="mt-1 text-ash">{note}</p>}<div className="rail -mx-4 mt-2 px-4 sm:-mx-8 sm:px-8">{children}</div></section>;
}

export function WatchlistButton({ item, source, className = "" }: { item?: CatalogItem; source?: Source; className?: string }) {
  const { watchlist, room, meId, refresh, toast } = useRoom();
  const [busy, setBusy] = useState(false);
  const saved = watchlist.find((w) => item ? w.tmdb_id === item.tmdb_id && w.media_type === item.media_type : w.source_id === source?.id);
  async function toggle() {
    setBusy(true);
    const db = supabase();
    const { error } = saved ? await db.from("watchlist").delete().eq("id", saved.id) : await db.from("watchlist").insert({
      room_id: room.id, added_by: meId, title: item?.title ?? source!.title, year: item?.year ?? source?.year ?? null,
      tmdb_id: item?.tmdb_id ?? null, media_type: item?.media_type ?? null, source_id: source?.id ?? null, poster_path: item?.poster ?? null,
    });
    // 23505: the other person added it a second ago. Same outcome.
    if (error && error.code !== "23505") toast("The watchlist did not update. Try again.", "bad");
    await refresh("watchlist");
    setBusy(false);
  }
  return <button onClick={toggle} disabled={busy} aria-pressed={!!saved} className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-blush/15 bg-blush/10 px-5 transition-colors hover:bg-blush/20 disabled:opacity-60 ${className}`}>{saved ? <><Check size={18} className="text-rose" />On our list</> : <><Plus size={18} />Watchlist</>}</button>;
}

// ── catalogue fetching ────────────────────────────────────────────────────
const cache = new Map<string, unknown>();
export function useTmdb<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string }>({ path: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path || cache.has(path)) return;
    const c = new AbortController();
    fetch(`/api/tmdb/${path}`, { signal: c.signal }).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      cache.set(path, j);
      setState({ path, data: j });
    }).catch((e) => { if (e.name !== "AbortError") setState({ path, error: e instanceof TypeError ? "You seem to be offline." : e.message }); });
    return () => c.abort();
  }, [path, n]);
  const data = path ? ((cache.get(path) as T | undefined) ?? (state.path === path ? state.data : undefined)) : undefined;
  const error = state.path === path ? state.error : undefined;
  const retry = useCallback(() => { setState({ path: null }); setN((x) => x + 1); }, []);
  return { data, error, loading: !!path && !data && !error, retry };
}

export function NoCatalogue() {
  return (
    <div className="glass rounded-3xl p-6 sm:p-8">
      <h2 className="text-2xl">The catalogue is not connected yet</h2>
      <p className="mt-2 max-w-prose text-ash">Posters, search and trailers come from TMDB, which is free. Add <code className="text-blush">TMDB_READ_TOKEN</code> to the server and this page fills in. Everything under “Ready to play” works without it.</p>
    </div>
  );
}
