"use client";
import { Check, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { bytes, runtime } from "@/lib/format";
import { checkLinks, type Checked } from "@/lib/probe";
import { estimateBytes } from "@/lib/quality";
import { toVtt } from "@/lib/subtitles";
import { supabase } from "@/lib/supabase/client";
import type { CatalogItem, Source } from "@/lib/types";
import { NoCatalogue, useTmdb } from "./cards";
import { useRoom } from "./room-provider";
import { useBase, useFeatures } from "./shell";
import { Button, Dialog, IconButton } from "./ui";
import { btn } from "./ui-classes";

const LANGS = [["en", "English"], ["hi", "Hindi"], ["bn", "Bengali"], ["ta", "Tamil"], ["te", "Telugu"], ["ml", "Malayalam"], ["mr", "Marathi"], ["pa", "Punjabi"], ["ur", "Urdu"], ["es", "Spanish"], ["fr", "French"], ["ja", "Japanese"], ["ko", "Korean"], ["und", "Other"]] as const;
type Film = Pick<CatalogItem, "tmdb_id" | "title" | "year">;
type Track = { id: string; label: string; lang: string };

export function SourceManager({ start }: { start: number | null }) {
  const { sources, refresh, toast } = useRoom();
  const { tmdb } = useFeatures();
  const base = useBase();
  const managed = sources.filter((s) => s.provider === "managed");
  const [editing, setEditing] = useState<number | null>(start);
  const [round, setRound] = useState(0);
  const [removing, setRemoving] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    const r = await fetch(`/api/sources/${removing!.id}`, { method: "DELETE" }).catch(() => null);
    toast(r?.ok ? "Link removed." : "That could not be removed.", r?.ok ? "info" : "bad");
    if (r?.ok) { await refresh("sources"); if (editing === removing!.tmdb_id) setEditing(null); }
    setBusy(false); setRemoving(null);
  }
  const edit = (id: number | null) => { setEditing(id); setRound((n) => n + 1); };
  return (
    <div className="max-w-3xl pt-6">
      <h1 className="text-5xl">Media sources</h1>
      <p className="mt-4 max-w-prose text-ash">Link a film from the catalogue to a video you are allowed to stream. It then plays for both of you, in sync, wherever that film appears.</p>
      {managed.length > 0 && (
        <ul aria-label="Linked films" className="mt-7">
          {managed.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-blush/12 py-4">
              <span className="min-w-0 flex-1 basis-52"><Link href={`${base}/film/${s.id}`} className="block text-lg hover:text-rose">{s.title}{s.year && <span className="text-ash"> ({s.year})</span>}</Link>
                <span className="text-sm text-ash">{s.kind.toUpperCase()}, {s.renditions.map((r) => `${r.height}p`).join(", ") || "one quality"}</span></span>
              <Button tone="quiet" onClick={() => edit(s.tmdb_id)}>Edit</Button>
              <IconButton label={`Remove ${s.title}`} onClick={() => setRemoving(s)}><Trash2 size={18} /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {tmdb ? <Editor key={`${editing}:${round}`} id={editing} onDone={() => edit(null)} /> : <div className="mt-8"><NoCatalogue /></div>}
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title={`Remove ${removing?.title}?`}>
        <p className="text-ash">The link, its subtitles and your place in the film go for both of you. The video itself stays where it is hosted.</p>
        <div className="mt-6 flex gap-3"><Button tone="danger" busy={busy} onClick={remove}>Remove link</Button><Button tone="quiet" onClick={() => setRemoving(null)}>Keep it</Button></div>
      </Dialog>
    </div>
  );
}

function Editor({ id, onDone }: { id: number | null; onDone: () => void }) {
  const { room, sources, refresh, toast } = useRoom();
  const [picked, setPicked] = useState<Film | null>(null);
  const looked = useTmdb<Film>(id ? `detail?type=movie&id=${id}` : null);
  const film = picked ?? looked.data ?? null;
  const old = sources.find((s) => s.provider === "managed" && s.tmdb_id === (film?.tmdb_id ?? id));
  const [kind, setKind] = useState<"mp4" | "hls">(old?.kind === "hls" ? "hls" : "mp4");
  const [mp4s, setMp4s] = useState<string[]>(() => (old?.kind === "mp4" ? old.renditions.flatMap((r) => r.ref ?? []) : [""]));
  const [hls, setHls] = useState(old?.kind === "hls" ? old.ref : "");
  const [license, setLicense] = useState(old?.license ?? "");
  const [rights, setRights] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [subs, setSubs] = useState<{ file: File; lang: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const links = kind === "hls" ? [hls] : mp4s;
  const change = (f: () => void) => { f(); setChecked(null); setError(""); };

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      if (!film) throw new Error("Choose the film first.");
      if (!checked) { setChecked(await checkLinks(kind, links)); return; }
      // Read the subtitles before saving, so a bad file stops here instead of half way through.
      const tracks = await Promise.all(subs.map(async ({ file, lang }) => {
        if (file.size > 550_000) throw new Error(`${file.name} is too large for a subtitle file.`);
        return { lang, label: LANGS.find(([c]) => c === lang)![1], vtt: toVtt(await file.text()) };
      }));
      const r = await fetch("/api/admin/sources", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        room: room.id, tmdb: film.tmdb_id, license, rights, duration: checked.duration,
        video: kind === "hls" ? { kind, url: hls.trim(), renditions: checked.renditions } : { kind, renditions: checked.renditions },
      }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (tracks.length) {
        const { error } = await supabase().from("subtitle_tracks").insert(tracks.map((t) => ({ ...t, source_id: j.id, room_id: room.id })));
        if (error) { await refresh("sources"); setSubs([]); throw new Error("The video is linked, but its subtitles did not save. Add them again."); }
      }
      await refresh("sources");
      toast(`${film.title} is ready to play.`);
      onDone();
    } catch (err) { setError(err instanceof TypeError ? "You seem to be offline." : (err as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <section aria-label="Link a film" className="mt-8 border-t border-blush/12 pt-8">
      <h2 className="text-2xl">{old ? `Edit ${old.title}` : "Link a film"}</h2>
      <form onSubmit={submit} className="mt-5 space-y-6">
        {film ? <p className="flex items-center gap-3"><span className="text-lg">{film.title}{film.year && <span className="text-ash"> ({film.year})</span>}</span><span className="text-sm text-smoke">TMDB {film.tmdb_id}</span>{!id && <Button type="button" tone="ghost" onClick={() => setPicked(null)}>Change</Button>}</p>
          : id ? <p className={looked.error ? "text-rose" : "text-ash"} role="status">{looked.error ?? "Looking up the film"}</p> : <FilmPicker onPick={setPicked} />}

        <div role="radiogroup" aria-label="Kind of link" className="flex gap-2">
          {([["mp4", "MP4 files"], ["hls", "HLS stream"]] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={busy} onClick={() => change(() => setKind(k))} className={btn(kind === k ? "primary" : "quiet")}>{l}</button>)}
        </div>
        {kind === "hls" ? <Url label="HLS playlist (.m3u8)" value={hls} onChange={(v) => change(() => setHls(v))} disabled={busy} /> : (
          <div className="space-y-3">
            <p className="text-sm text-ash">One link per size of the same film. The quality is read from each file. Include one at 360p or below for low-data mode.</p>
            {mp4s.map((u, i) => (
              <div key={i} className="flex items-end gap-2"><div className="flex-1"><Url label={`MP4 link ${i + 1}`} value={u} disabled={busy} onChange={(v) => change(() => setMp4s(mp4s.map((x, n) => (n === i ? v : x))))} /></div>
                {mp4s.length > 1 && <IconButton type="button" label={`Remove link ${i + 1}`} disabled={busy} onClick={() => change(() => setMp4s(mp4s.filter((_, n) => n !== i)))}><X size={18} /></IconButton>}</div>
            ))}
            {mp4s.length < 5 && <Button type="button" tone="ghost" className="-ml-4" disabled={busy} onClick={() => change(() => setMp4s([...mp4s, ""]))}><Plus size={17} />Add another quality</Button>}
          </div>
        )}

        <Subtitles source={old ?? null} subs={subs} setSubs={setSubs} />
        <label className="block"><span className="mb-1.5 block text-sm text-ash">Licence or permission</span><input required maxLength={200} value={license} onChange={(e) => setLicense(e.target.value)} placeholder="CC BY 3.0, or who gave you permission" className="field" /></label>
        <label className="flex gap-3"><input type="checkbox" required checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1 size-5 accent-rose" /><span>I have the right to stream and share this video.</span></label>

        {checked && <div role="status" className="glass rounded-2xl p-5">
          <p className="flex items-center gap-2 text-emerald-300"><Check size={18} />Plays in this browser. {runtime(checked.duration)}</p>
          <ul className="mt-2 text-sm text-ash">{checked.renditions.map((r) => <li key={r.height}>{r.height}p, about {bytes(r.bytes ?? estimateBytes(r.kbps, checked.duration))}</li>)}</ul>
          {checked.guessed && <p className="mt-2 text-sm text-ash">The host does not share file sizes, so data use is a rough guess.</p>}
        </div>}
        {error && <p role="alert" className="rounded-xl bg-burgundy/35 px-4 py-3 text-blush">{error}</p>}
        <div className="flex gap-3"><Button busy={busy}>{checked ? "Save link" : "Check links"}</Button>{(id || film) && <Button type="button" tone="quiet" disabled={busy} onClick={onDone}>Cancel</Button>}</div>
      </form>
    </section>
  );
}

function Url({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  return <label className="block"><span className="mb-1.5 block text-sm text-ash">{label}</span><input required type="url" inputMode="url" maxLength={2000} placeholder="https://" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="field" /></label>;
}

function FilmPicker({ onPick }: { onPick: (f: Film) => void }) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  useEffect(() => { const t = setTimeout(() => setAsked(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const found = useTmdb<{ items: CatalogItem[] }>(asked.length > 1 ? `search?q=${encodeURIComponent(asked)}&page=1` : null);
  const byId = useTmdb<CatalogItem>(/^\d{1,9}$/.test(asked) && Number(asked) > 0 ? `detail?type=movie&id=${asked}` : null);
  const films = [...(byId.data ? [byId.data] : []), ...(found.data?.items ?? []).filter((i) => i.media_type === "movie" && i.tmdb_id !== byId.data?.tmdb_id)].slice(0, 6);
  return (
    <div>
      <label className="block"><span className="mb-1.5 block text-sm text-ash">Film title or TMDB ID</span><input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} autoComplete="off" className="field" /></label>
      {films.length > 0 && <ul aria-label="Matching films" className="mt-2 rounded-2xl border border-blush/12 p-1.5">{films.map((f) => <li key={f.tmdb_id}><button type="button" onClick={() => onPick(f)} className="flex min-h-11 w-full items-center justify-between gap-4 rounded-xl px-3 text-left hover:bg-blush/10"><span>{f.title}{f.year && <span className="text-ash"> ({f.year})</span>}</span><span className="text-sm text-smoke">{f.tmdb_id}</span></button></li>)}</ul>}
      {asked.length > 1 && !films.length && !found.loading && !byId.loading && <p className="mt-2 text-sm text-ash">{found.error ?? "No film matches that."}</p>}
    </div>
  );
}

function Subtitles({ source, subs, setSubs }: { source: Source | null; subs: { file: File; lang: string }[]; setSubs: (s: { file: File; lang: string }[]) => void }) {
  const { room, toast } = useRoom();
  const [saved, setSaved] = useState<Track[]>([]);
  const id = source?.id;
  useEffect(() => {
    if (!id) return;
    let stop = false;
    void supabase().from("subtitle_tracks").select("id,label,lang").eq("source_id", id).eq("room_id", room.id).order("created_at").then(({ data }) => { if (!stop) setSaved((data as Track[]) ?? []); });
    return () => { stop = true; };
  }, [id, room.id]);
  async function drop(t: Track) {
    const { error } = await supabase().from("subtitle_tracks").delete().eq("id", t.id);
    if (error) toast("Those subtitles were not removed.", "bad"); else setSaved((s) => s.filter((x) => x.id !== t.id));
  }
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm text-ash">Subtitles (optional)</legend>
      {id && saved.map((t) => <p key={t.id} className="flex items-center justify-between"><span>{t.label}</span><IconButton type="button" label={`Remove ${t.label} subtitles`} onClick={() => drop(t)}><X size={18} /></IconButton></p>)}
      {subs.map((s, i) => (
        <div key={i} className="mb-2 flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{s.file.name}</span>
          <select aria-label={`Language of ${s.file.name}`} value={s.lang} onChange={(e) => setSubs(subs.map((x, n) => (n === i ? { ...x, lang: e.target.value } : x)))} className="field w-36">{LANGS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
          <IconButton type="button" label={`Leave out ${s.file.name}`} onClick={() => setSubs(subs.filter((_, n) => n !== i))}><X size={18} /></IconButton></div>
      ))}
      <input type="file" aria-label="Subtitle files" accept=".srt,.vtt" multiple onChange={(e) => { setSubs([...subs, ...[...(e.target.files ?? [])].map((file) => ({ file, lang: "en" }))]); e.target.value = ""; }} className="field file:mr-4 file:rounded-full file:border-0 file:bg-blush/15 file:px-4 file:py-1.5 file:text-cream" />
    </fieldset>
  );
}
