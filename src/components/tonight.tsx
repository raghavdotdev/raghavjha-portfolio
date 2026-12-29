"use client";
import { Copy, Dices, Play, Share2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useData } from "@/lib/data-usage";
import { dayIn, timeIn } from "@/lib/format";
import { supabase } from "@/lib/supabase/client";
import type { CatalogItem, Source } from "@/lib/types";
import { CatalogCard, FilmCard, Row, useTmdb } from "./cards";
import { useRoom } from "./room-provider";
import { useBase, useFeatures } from "./shell";
import { TwoSkies } from "./two-skies";
import { Button, Dialog, useSecond } from "./ui";
import { btn } from "./ui-classes";

export function Tonight() {
  const { sources, history, me, partner, partnerPresence } = useRoom();
  const base = useBase();
  const { tmdb } = useFeatures();
  const low = useData().lowData;
  const [picking, setPicking] = useState(false);
  // One small request, and only where there is something to show.
  const trending = useTmdb<{ items: CatalogItem[] }>(tmdb ? "trending" : null);
  const byId = new Map(sources.map((s) => [s.id, s]));
  const going = history.filter((h) => !h.completed && h.position > 20 && byId.has(h.source_id));
  const together = history.filter((h) => h.together && byId.has(h.source_id));
  const mine = sources.filter((s) => s.room_id).reverse();
  const library = sources.filter((s) => !s.room_id);
  const latest = going[0] && byId.get(going[0].source_id);
  const hero = latest?.still ?? "/stills/charade-wide.webp";

  return (
    <>
      <section className="relative isolate -mx-4 -mt-20 flex min-h-[min(44rem,86dvh)] flex-col justify-end overflow-hidden px-4 pb-10 pt-28 sm:-mx-8 sm:px-8">
        <div className="absolute inset-0 -z-10 bg-cover bg-[60%_28%]" style={{ backgroundImage: `url(${hero})` }}>
          <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/65 to-ink/30" />
          <div className="absolute inset-0 bg-gradient-to-r from-ink/80 to-transparent" />
        </div>
        <TwoSkies me={me} partner={partner} together={!!partnerPresence} />
        <h1 className="mt-6 max-w-3xl text-[2.6rem] leading-[1.05] sm:text-6xl">{latest ? <>Pick up <em>{latest.title}</em> where you left it.</> : "What are we watching tonight?"}</h1>
        <NextNight />
        <div className="mt-7 flex flex-wrap gap-3">
          {latest ? <Link href={`${base}/film/${latest.id}`} className={btn("primary", "px-7")}><Play size={18} fill="currentColor" />Continue</Link> : <a href="#ready" className={btn("primary", "px-7")}><Play size={18} fill="currentColor" />Choose a film</a>}
          <Button tone="quiet" onClick={() => setPicking(true)}><Dices size={18} />Decide for us</Button>
        </div>
      </section>
      {!partner && <Invite />}
      {going.length > 1 && <Row title="Continue watching">{going.map((h) => <FilmCard key={h.source_id} s={byId.get(h.source_id)!} history={h} />)}</Row>}
      {mine.length > 0 && <Row title="Yours">{mine.map((s) => <FilmCard key={s.id} s={s} history={history.find((h) => h.source_id === s.id)} />)}</Row>}
      <div id="ready" className="scroll-mt-20"><Row title="Ready to play" note="Free and legal: public domain and openly licensed films.">{library.map((s) => <FilmCard key={s.id} s={s} history={history.find((h) => h.source_id === s.id && !h.completed)} />)}</Row></div>
      {trending.data && <Row title="Everyone is talking about" note="From the TMDB catalogue. Open one to see where it is streaming.">{trending.data.items.slice(0, low ? 8 : 16).map((i) => <div key={`${i.media_type}${i.tmdb_id}`} className="w-34 sm:w-40"><CatalogCard item={i} /></div>)}</Row>}
      {together.length > 0 && <Row title="Watched together">{together.map((h) => <FilmCard key={h.source_id} s={byId.get(h.source_id)!} />)}</Row>}
      <Picker open={picking} onClose={() => setPicking(false)} />
    </>
  );
}

export function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h ${m} min` : h ? `${h} h ${m} min` : `${m} min ${String(s % 60).padStart(2, "0")} s`;
}

function NextNight() {
  const { nights, me, partner } = useRoom();
  const now = useSecond();
  const next = nights.find((n) => Date.parse(n.starts_at) > now - 3 * 3600_000);
  if (!now || !next) return null;
  const at = Date.parse(next.starts_at);
  return (
    <p className="mt-4 text-lg text-blush"><span className="font-title text-2xl tabular-nums">{at > now ? countdown(at - now) : "Now"}</span>{at > now ? " until " : ": "}{next.title}
      <span className="block text-base text-ash">{dayIn(me.time_zone, at)}, {timeIn(me.time_zone, at)} for you{partner && `, ${timeIn(partner.time_zone, at)} for ${partner.display_name}`}</span></p>
  );
}

export function useInvite() {
  const { room } = useRoom();
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => { void supabase().from("room_invites").select("token").eq("room_id", room.id).single().then(({ data }) => setToken(data?.token ?? null)); }, [room.id]);
  return { link: token && typeof location !== "undefined" ? `${location.origin}/join/${token}` : null, setToken };
}
export function InviteLink({ link }: { link: string | null }) {
  const { toast, room } = useRoom();
  const share = typeof navigator !== "undefined" && "share" in navigator;
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <input readOnly value={link ?? "Loading…"} aria-label="Invitation link" onFocus={(e) => e.target.select()} className="field min-w-0 flex-1 text-sm" />
      <div className="flex gap-2">
        <Button disabled={!link} onClick={() => navigator.clipboard.writeText(link!).then(() => toast("Link copied. Send it to one person only."), () => toast("Select the link and copy it.", "bad"))}><Copy size={17} />Copy link</Button>
        {share && <Button tone="quiet" disabled={!link} aria-label="Share link" onClick={() => void navigator.share({ title: room.name, text: "I saved you a seat.", url: link! }).catch(() => {})}><Share2 size={17} /></Button>}
      </div>
    </div>
  );
}
function Invite() {
  const { link } = useInvite();
  return <section className="glass mt-8 rounded-3xl p-6 sm:p-8"><h2 className="text-2xl">The other seat is empty</h2><p className="mb-5 mt-1 text-ash">Send this link. They type their name and they are in.</p><InviteLink link={link} /></section>;
}

function Picker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { sources, watchlist, history } = useRoom();
  const router = useRouter();
  const base = useBase();
  const [pick, setPick] = useState<Source | null>(null);
  const [rolling, setRolling] = useState(false);
  const done = new Set(history.filter((h) => h.completed).map((h) => h.source_id));
  const ready = sources.filter((s) => s.status === "ready" && !s.ref.startsWith("/samples/"));
  const listed = ready.filter((s) => watchlist.some((w) => w.source_id === s.id || (w.tmdb_id && w.tmdb_id === s.tmdb_id)));
  // Prefer things you both saved, then things you have not seen.
  const pool = [listed.filter((s) => !done.has(s.id)), ready.filter((s) => !done.has(s.id)), ready].find((p) => p.length > (pick ? 1 : 0)) ?? ready;
  function roll() {
    setRolling(true);
    let n = 0;
    const t = setInterval(() => {
      setPick((p) => { const o = pool.filter((s) => s.id !== p?.id); return o[Math.floor(Math.random() * o.length)] ?? p; });
      if (++n > 9) { clearInterval(t); setRolling(false); }
    }, 90);
  }
  return (
    <Dialog open={open} onClose={onClose} title={pick && !rolling ? "It is decided" : "Leave it to chance"}>
      <div className="relative grid aspect-[16/10] place-items-end overflow-hidden rounded-2xl bg-plum bg-cover bg-center" style={pick?.still ? { backgroundImage: `linear-gradient(to top,#080506ee,transparent),url(${pick.still})` } : undefined}>
        <p className="w-full p-5 font-title text-3xl">{pick?.title ?? "?"}</p>
      </div>
      <p className="mt-3 min-h-12 text-ash">{pick && !rolling ? pick.synopsis : listed.length ? "Choosing from your watchlist first." : "Choosing from everything ready to play."}</p>
      <div className="mt-4 flex gap-3">
        {pick && !rolling && <Button onClick={() => router.push(`${base}/film/${pick.id}`)} className="flex-1">This one</Button>}
        <Button tone={pick ? "quiet" : "primary"} onClick={roll} disabled={rolling} className="flex-1"><Dices size={18} />{pick ? "Again" : "Roll"}</Button>
      </div>
    </Dialog>
  );
}
