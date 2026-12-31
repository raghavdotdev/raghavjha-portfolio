"use client";
import { Play, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { setData, totalUsed, useData } from "@/lib/data-usage";
import { bytes, clock, runtime } from "@/lib/format";
import { renditionBytes, pickUnder, watchEstimate } from "@/lib/quality";
import { WatchlistButton } from "./cards";
import { useRoom } from "./room-provider";
import { useBase, useFeatures } from "./shell";
import { SubtitleUpload } from "./subtitle-upload";
import { Button, Dialog, Switch } from "./ui";
import { btn } from "./ui-classes";

export function FilmPage({ id }: { id: string }) {
  const { room, meId, sources, history, command, partner, partnerPresence, toast, refresh } = useRoom();
  const { admin, progressive } = useFeatures();
  const router = useRouter();
  const base = useBase();
  const data = useData();
  const low = data.lowData;
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const s = sources.find((x) => x.id === id);
  if (!s) return <div className="grid min-h-[60dvh] place-items-center text-center"><div><h1 className="text-4xl">That film is not in your room.</h1><Link href={base} className={btn("quiet", "mt-6")}>Back to tonight</Link></div></div>;
  const h = history.find((x) => x.source_id === id && !x.completed && x.position > 20);
  const chosen = pickUnder(s.renditions, low ? 360 : 1080)?.height;
  const estimate = watchEstimate(s, low ? 360 : 1080, h?.position ?? 0);
  const available = Math.max(0, data.budgetMB * 1e6 - totalUsed(data));

  async function play(from?: number) {
    setBusy(true);
    if (await command("load", { source: id, position: from })) router.push(`${base}/watch?play=1`);
    else setBusy(false);
  }
  async function remove() {
    const r = await fetch(`/api/sources/${id}`, { method: "DELETE" });
    if (!r.ok) { toast("That could not be removed.", "bad"); return; }
    await refresh("sources");
    router.push(base);
  }
  return (
    <article>
      <div className="relative -mx-4 -mt-20 min-h-[58dvh] overflow-hidden bg-gradient-to-br from-wine to-ink sm:-mx-8">
        {s.still && <div className="absolute inset-0 bg-cover bg-center opacity-80" style={{ backgroundImage: `url(${s.still})` }} />}
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/50 to-ink/20" />
        <div className="relative flex min-h-[58dvh] flex-col justify-end px-4 pb-6 pt-28 sm:px-8">
          <h1 className="max-w-4xl text-5xl leading-none sm:text-7xl">{s.title}</h1>
          <p className="mt-4 text-ash">{[s.year, runtime(s.duration_s), s.license].filter(Boolean).join("  ·  ")}</p>
        </div>
      </div>
      <div className="mt-4 grid gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div>
          {s.synopsis && <p className="max-w-prose text-lg leading-relaxed text-cream/90">{s.synopsis}</p>}
          <div className="mt-7 flex flex-wrap gap-3">
            {s.provider === "reviewed_torrent" && !progressive ? <p className="text-ash">Progressive streaming is disabled on this deployment. Use the reviewed import option instead.</p> : s.status === "ready" ? <>
              <Button busy={busy} onClick={() => play()} className="min-h-13 px-9 text-lg">{!busy && <Play size={20} fill="currentColor" />}{h ? `Resume at ${clock(h.position)}` : "Play"}</Button>
              {h && <Button tone="quiet" disabled={busy} onClick={() => play(0)} className="min-h-13"><RotateCcw size={17} />From the start</Button>}
            </> : <p className="glass rounded-2xl px-5 py-4">{s.status === "failed" ? `Conversion failed. ${s.error ?? ""}` : s.status === "uploading" ? "This upload did not finish. Remove it and try again." : "Being converted into data-friendly qualities. It will appear here when it is done."}</p>}
            <WatchlistButton source={s} className="min-h-13" />
          </div>
          {s.provider === "reviewed_torrent" && progressive && <p className="mt-4 text-ash">This source may use original quality or experimental live conversion. It depends on peers and may only allow seeking through published segments. <Link className="underline text-blush" href={`${base}/add`}>Import and convert instead</Link>.</p>}
          <p className="mt-4 text-ash">{!partner ? "You can start alone. Your place is saved." : partnerPresence ? `It plays for ${partner.display_name} too, at the same second.` : `${partner.display_name} is offline. They can join from wherever you have got to.`}</p>
          {s.attribution && <p className="mt-8 text-sm text-smoke">{s.attribution}</p>}
          <div className="mt-8 flex flex-wrap gap-3"><SubtitleUpload source={s} />{s.provider === "managed" ? admin && <Link href={`${base}/sources?tmdb=${s.tmdb_id}`} className={btn("ghost")}>Change its video links</Link> : s.room_id && (s.provider !== "reviewed_torrent" || (admin && room.owner_id === meId)) && <Button tone="ghost" onClick={() => setRemoving(true)}><Trash2 size={17} />Remove film</Button>}</div>
        </div>
        <aside className="glass h-fit rounded-3xl p-6">
          <h2 className="text-xl">What it will cost you</h2>
          {s.provider === "local" ? <p className="mt-2 text-ash">Nothing. You each open your own copy, and only the play position is shared.</p> :
            s.renditions.length === 0 ? <p className="mt-2 text-ash">The source does not say how big it is. The counter in the theatre may estimate usage; the actual transfer can vary.</p> :
              <table className="mt-3 w-full text-left tabular-nums"><thead className="sr-only"><tr><th>Quality</th><th>Data for the whole film</th></tr></thead><tbody>
                {[...s.renditions].sort((a, b) => a.height - b.height).map((r) => (
                  <tr key={r.height} className={`border-t border-blush/8 first:border-0 ${r.height === chosen ? "text-rose" : "text-cream/85"}`}><td className="py-2.5">{r.height}p{r.height === chosen && <span className="ml-2 text-sm">your setting</span>}</td><td className="text-right">{renditionBytes(r, s.duration_s) === null ? "Unknown" : bytes(renditionBytes(r, s.duration_s)!)}</td></tr>
                ))}</tbody></table>}
          {s.provider !== "local" && <div className="mt-3 rounded-2xl border border-blush/10 p-3 text-sm" role="status">
            <p className="text-ash">Your estimated budget left: <strong className="text-cream">{bytes(available)}</strong></p>
            <p className="mt-1 text-ash">{estimate ? `About ${bytes(estimate.bytes)} for ${h ? "the remaining film" : "this film"} at your current auto quality.` : "This film has no reliable data estimate."}</p>
            {estimate && estimate.bytes > available && <p className="mt-2 text-rose">This may exceed your remaining data. Consider a lower quality or a different film.</p>}
            {low && chosen && chosen > 360 && <p className="mt-2 text-rose">No 360p or lower option is listed for this film.</p>}
            <p className="mt-2 text-smoke">Video estimate only; voice calls, retries and preloading may use extra data. This does not enforce a data cap.</p>
          </div>}
          {s.provider !== "local" && <div className="mt-3 border-t border-blush/10 pt-1"><Switch checked={low} onChange={(lowData) => setData({ lowData })} label="Low-data mode" hint={low && chosen && chosen > 360 ? `This film only comes in ${chosen}p, so that is what plays.` : "Keeps this device at 360p or below when the film offers it."} /></div>}
        </aside>
      </div>
      <Dialog open={removing} onClose={() => setRemoving(false)} title={`Remove ${s.title}?`}><p className="text-ash">It disappears for both of you, along with its file and your place in it. This cannot be undone.</p><div className="mt-6 flex gap-3"><Button tone="danger" onClick={remove}>Remove film</Button><Button tone="quiet" onClick={() => setRemoving(false)}>Keep it</Button></div></Dialog>
    </article>
  );
}

