"use client";
import { X } from "lucide-react";
import Link from "next/link";
import { useData } from "@/lib/data-usage";
import { supabase } from "@/lib/supabase/client";
import { poster } from "./cards";
import { useRoom } from "./room-provider";
import { useBase } from "./shell";
import { btn } from "./ui-classes";

export function Watchlist() {
  const { watchlist, sources, members, refresh, toast } = useRoom();
  const base = useBase();
  const low = useData().lowData;
  return (
    <div className="pt-6">
      <h1 className="text-5xl">Our watchlist</h1>
      {!watchlist.length && <div className="mt-6"><p className="mb-5 max-w-prose text-lg text-ash">Save anything either of you wants to see. It shows up here for both.</p><Link href={`${base}/browse`} className={btn("primary")}>Browse films</Link></div>}
      <ul className="mt-8 grid grid-cols-3 gap-x-3 gap-y-7 sm:grid-cols-4 sm:gap-x-5 lg:grid-cols-6">
        {watchlist.map((w) => {
          const s = sources.find((x) => x.id === w.source_id || (w.tmdb_id && x.tmdb_id === w.tmdb_id && x.media_type === w.media_type));
          const by = members.find((m) => m.id === w.added_by);
          return (
            <li key={w.id} className="group relative">
              <Link prefetch={false} href={s ? `${base}/film/${s.id}` : `${base}/title/${w.media_type}/${w.tmdb_id}`}>
                <div className="aspect-[2/3] overflow-hidden rounded-xl bg-gradient-to-br from-wine to-plum">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {w.poster_path || s?.still ? <img src={w.poster_path ? poster(w.poster_path, low) : s!.still!} alt="" loading="lazy" className="size-full object-cover" /> : <span className="grid size-full place-items-center p-3 text-center font-title text-xl">{w.title}</span>}
                </div>
                <h2 className="mt-2 line-clamp-2 font-sans font-medium leading-snug">{w.title}</h2>
                <p className="text-sm">{s?.status === "ready" ? <span className="text-emerald-300">Ready to play</span> : <span className="text-smoke">Catalogue only</span>}</p>
                {by && <p className="text-sm text-ash">{by.display_name}&apos;s pick</p>}
              </Link>
              <button aria-label={`Remove ${w.title}`} onClick={async () => { const { error } = await supabase().from("watchlist").delete().eq("id", w.id); if (error) toast("That did not come off the list.", "bad"); await refresh("watchlist"); }} className="absolute right-1.5 top-1.5 grid size-10 place-items-center rounded-full bg-ink/75 text-cream transition-opacity hover:bg-burgundy focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100"><X size={17} /></button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
