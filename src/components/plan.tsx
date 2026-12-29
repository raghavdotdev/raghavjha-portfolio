"use client";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { city, dayIn, timeIn, zonedToUtc } from "@/lib/format";
import { supabase } from "@/lib/supabase/client";
import { useRoom } from "./room-provider";
import { countdown } from "./tonight";
import { Button, IconButton, useSecond } from "./ui";

function hourIn(tz: string, at: number) { return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: tz }).format(at)); }
/** How reasonable is it to start a film at this hour? */
function mood(h: number) {
  if (h >= 18 && h <= 22) return { text: "a good evening hour", ok: 2 };
  if (h >= 9 && h < 18) return { text: "daytime", ok: 1 };
  if (h === 23 || h === 0) return { text: "late, but possible", ok: 1 };
  if (h >= 6 && h < 9) return { text: "early morning", ok: 1 };
  return { text: "the middle of the night", ok: 0 };
}
const localInput = (tz: string, at: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

export function Plan() {
  const { nights, sources, watchlist, me, partner, meId, room, refresh, toast } = useRoom();
  const now = useSecond();
  const [when, setWhen] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const at = when ? zonedToUtc(when, me.time_zone).getTime() : null;
  const titles = [...new Set([...watchlist.map((w) => w.title), ...sources.map((s) => s.title)])];
  const upcoming = nights.filter((n) => Date.parse(n.starts_at) > now - 3 * 3600_000);

  // The next few hours that work for both, best first.
  const ideas = !now || !partner ? [] : Array.from({ length: 72 }, (_, i) => (Math.floor(now / 3600_000) + 2 + i) * 3600_000)
    .map((t) => ({ t, score: Math.min(mood(hourIn(me.time_zone, t)).ok, mood(hourIn(partner.time_zone, t)).ok) * 10 + mood(hourIn(me.time_zone, t)).ok + mood(hourIn(partner.time_zone, t)).ok }))
    .filter((x) => x.score >= 12).sort((a, b) => b.score - a.score || a.t - b.t).filter((x, i, all) => all.findIndex((y) => Math.abs(y.t - x.t) < 4 * 3600_000) === i).slice(0, 4).sort((a, b) => a.t - b.t);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!at || !title.trim()) return;
    if (at < now) { toast("That time has already passed.", "bad"); return; }
    setBusy(true);
    const { error } = await supabase().from("movie_nights").insert({ room_id: room.id, title: title.trim(), starts_at: new Date(at).toISOString(), created_by: meId, source_id: sources.find((s) => s.title === title.trim())?.id ?? null });
    if (error) toast("The night was not saved. Try again.", "bad"); else { setWhen(""); setTitle(""); await refresh("nights"); }
    setBusy(false);
  }
  return (
    <div className="grid gap-12 pt-6 lg:grid-cols-[1fr_1fr]">
      <section>
        <h1 className="text-5xl">Plan a night</h1>
        <form onSubmit={save} className="mt-7 space-y-5">
          <label className="block"><span className="mb-1.5 block text-sm text-ash">What are you watching?</span><input value={title} onChange={(e) => setTitle(e.target.value)} list="titles" maxLength={200} required placeholder="Decide later, or type a title" className="field" /><datalist id="titles">{titles.map((t) => <option key={t} value={t} />)}</datalist></label>
          <label className="block"><span className="mb-1.5 block text-sm text-ash">When, in your time ({city(me.time_zone)})</span><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required className="field" /></label>
          {ideas.length > 0 && !when && <div><p className="mb-2 text-sm text-ash">Times that suit you both</p><div className="flex flex-wrap gap-2">{ideas.map(({ t }) => <button type="button" key={t} onClick={() => setWhen(localInput(me.time_zone, t))} className="min-h-11 rounded-2xl bg-blush/10 px-4 py-2 text-left text-sm leading-tight hover:bg-blush/20">{dayIn(me.time_zone, t)}, {timeIn(me.time_zone, t)}<span className="block text-ash">{timeIn(partner!.time_zone, t)} for {partner!.display_name}</span></button>)}</div></div>}
          {at && partner && (
            <div className="glass grid grid-cols-2 gap-4 rounded-3xl p-5" data-testid="zone-preview">
              {[me, partner].map((p) => <div key={p.id}><p className="text-sm text-ash">{p.id === meId ? "You" : p.display_name}, {city(p.time_zone)}</p><p className="font-title text-3xl">{timeIn(p.time_zone, at)}</p><p className="text-sm">{dayIn(p.time_zone, at)}</p><p className={`mt-1 text-sm ${mood(hourIn(p.time_zone, at)).ok ? "text-ash" : "text-rose"}`}>{mood(hourIn(p.time_zone, at)).text}</p></div>)}
            </div>
          )}
          <Button busy={busy} className="w-full sm:w-auto">Save the date</Button>
        </form>
      </section>
      <section>
        <h2 className="text-3xl">Coming up</h2>
        {!upcoming.length && <p className="mt-3 text-ash">Nothing planned yet.</p>}
        <ul className="mt-5 space-y-4">{upcoming.map((n) => { const t = Date.parse(n.starts_at); return (
          <li key={n.id} className="glass flex items-start gap-4 rounded-3xl p-5">
            <div className="min-w-0 flex-1"><p className="font-title text-3xl tabular-nums text-rose">{!now ? "\u00a0" : t > now ? countdown(t - now) : "Now"}</p><h3 className="mt-1 text-xl">{n.title}</h3><p className="mt-1 text-sm text-ash">{dayIn(me.time_zone, t)}, {timeIn(me.time_zone, t)} for you{partner && <><br />{dayIn(partner.time_zone, t)}, {timeIn(partner.time_zone, t)} for {partner.display_name}</>}</p></div>
            <IconButton label={`Cancel ${n.title}`} onClick={async () => { const { error } = await supabase().from("movie_nights").delete().eq("id", n.id); if (error) toast("That night was not cancelled.", "bad"); await refresh("nights"); }}><Trash2 size={18} /></IconButton>
          </li>); })}</ul>
      </section>
    </div>
  );
}
