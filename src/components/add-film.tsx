"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { bytes } from "@/lib/format";
import type { EpisodeIdentifier } from "@/lib/media-identifiers";
import type { ArchiveCandidate } from "@/lib/archive-discovery";
import { probeLink, probeVideo } from "@/lib/probe";
import { labelLevels } from "@/lib/quality";
import { supabase } from "@/lib/supabase/client";
import { useRoom } from "./room-provider";
import { useBase, useFeatures } from "./shell";
import { Button } from "./ui";
import { TorrentRequests } from "./torrent-requests";

type Mode = "link" | "archive" | "upload" | "local" | "provider";

export function AddFilm({ title: t0, year, tmdb, type, episode, initialArchive = false }: { title: string; year: number | null; tmdb: number | null; type: "movie" | "tv"; episode?: EpisodeIdentifier | null; initialArchive?: boolean }) {
  const { room, meId, refresh } = useRoom();
  const { storage, providers, admin } = useFeatures();
  const router = useRouter();
  const base = useBase();
  const [mode, setMode] = useState<Mode>(initialArchive ? "archive" : "link");
  const [title, setTitle] = useState(t0);
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [convert, setConvert] = useState(true);
  const [provider, setProvider] = useState(providers[0]?.id ?? "");
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);
  const [candidates, setCandidates] = useState<ArchiveCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  async function findOpenCopies() {
    setSearching(true); setSearchError(""); setCandidates(null);
    try {
      const r = await fetch(`/api/archive?q=${encodeURIComponent(title.trim())}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setCandidates(j.items);
    } catch (e) { setSearchError(e instanceof Error ? e.message : "Search failed."); }
    finally { setSearching(false); }
  }

  async function save(row: Record<string, unknown>) {
    const id = crypto.randomUUID();
    const { error } = await supabase().from("media_sources").insert({
      id, room_id: room.id, uploaded_by: meId, rights_confirmed: true, title: title.trim(), year, status: "ready", license: "Shared with permission",
      ...(tmdb ? { tmdb_id: tmdb, media_type: type } : {}), ...row,
      ...(episode ? { tmdb_id: episode.seriesId, media_type: "tv", season_number: episode.season, episode_number: episode.episode } : {}),
    });
    if (error) throw new Error("That could not be saved to your room.");
    await refresh("sources");
    router.push(`${base}/film/${id}`);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(""); setProgress(0);
    try {
      if (!rights) throw new Error("Confirm that you have permission to use this copy.");
      if (mode === "link") {
        const u = new URL(url);
        if (u.protocol !== "https:" && u.hostname !== "localhost") throw new Error("The link must start with https://");
        setBusy("Checking the video");
        const hls = /\.m3u8($|\?)/i.test(url);
        const p = await probeLink(url, hls);
        await save({ provider: "direct", kind: hls ? "hls" : "mp4", ref: url, duration_s: p.duration, renditions: p.renditions });
      } else if (mode === "provider") {
        const p = providers.find((x) => x.id === provider)!;
        await save({ provider: "configured", provider_config: p.id, kind: p.kind, ref: url.trim(), license: p.name });
      } else if (mode === "archive") {
        setBusy("Asking the Internet Archive");
        const r = await fetch(`/api/archive?item=${encodeURIComponent(url.trim())}`);
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        await save({ provider: "archive", kind: "mp4", ref: j.item, title: title.trim() || j.title.slice(0, 200), year: year ?? j.year, synopsis: j.synopsis, duration_s: j.duration, renditions: j.renditions, license: /publicdomain/.test(j.license) ? "Public domain" : "Internet Archive", attribution: j.license });
      } else if (mode === "local") {
        if (!file) throw new Error("Choose your file first.");
        setBusy("Reading the length");
        const obj = URL.createObjectURL(file);
        const p = await probeVideo(obj).finally(() => URL.revokeObjectURL(obj));
        await save({ provider: "local", kind: "file", ref: file.name.slice(0, 300), duration_s: p.duration, license: "Your own copies" });
      } else {
        if (!file) throw new Error("Choose a video first.");
        setBusy("Preparing");
        const obj = URL.createObjectURL(file);
        const info = await probeVideo(obj).catch(() => null);
        URL.revokeObjectURL(obj);
        if (!info && !convert) throw new Error("Browsers cannot play this file directly. Turn on conversion.");
        const r = await fetch("/api/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room: room.id, title, filename: file.name, type: file.type, size: file.size, rights: true, ...(tmdb ? { media: episode ? {type:"episode", id:episode.seriesId, season:episode.season, episode:episode.episode} : {type,id:tmdb} } : {}) }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        setBusy("Uploading");
        await new Promise<void>((ok, no) => {
          const x = new XMLHttpRequest();
          x.open("PUT", j.url); x.setRequestHeader("Content-Type", j.type);
          x.upload.onprogress = (ev) => setProgress(ev.loaded / ev.total);
          x.onload = () => (x.status < 300 ? ok() : no(new Error(x.status === 413 ? "Your storage plan does not accept files this large." : `Storage refused the upload (${x.status}).`)));
          x.onerror = () => no(new Error("The upload was interrupted. If this keeps happening, check the storage CORS settings."));
          x.send(file);
        });
        const done = await fetch("/api/upload", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: j.id, convert, duration: info?.duration ?? null, height: info?.height ? labelLevels([{ width: 0, height: info.height }])[0] : null, size: file.size }) });
        if (!done.ok) throw new Error((await done.json()).error);
        await refresh("sources");
        router.push(`${base}/film/${j.id}`);
      }
    } catch (err) { setError(err instanceof TypeError ? "That does not look like a full link." : (err as Error).message); setBusy(""); setProgress(0); }
  }
  const tabs: [Mode, string, string][] = [
    ["link", "Video link", "An MP4 or HLS (.m3u8) address you are allowed to stream."],
    ["archive", "Internet Archive", "Search items with open-license claims or paste a verified page link."],
    ["local", "We both have the file", "Each opens their own copy. No upload, no data, perfect sync."],
    ["upload", "Upload a file", "Stored privately for your room and converted to small sizes."],
    ...(providers.length ? [["provider", "Streaming service", "A provider set up on this server."] as [Mode, string, string]] : []),
  ];
  const picker = <label className="block"><span className="mb-1.5 block text-sm text-ash">Video file</span><input type="file" accept="video/*,.mkv" required onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[._]+/g, " ").slice(0, 200)); }} className="field file:mr-4 file:rounded-full file:border-0 file:bg-blush/15 file:px-4 file:py-1.5 file:text-cream" />{file && <span className="mt-1 block text-sm text-ash">{bytes(file.size)}</span>}</label>;
  return (
    <div className="max-w-3xl pt-6">
      <h1 className="text-5xl">{episode ? "Add an episode" : "Add a film"}</h1>
      {episode && <p className="mt-3 text-ash">Season {episode.season}, episode {episode.episode} · link or upload the exact copy you are authorized to share.</p>}
      <div role="radiogroup" aria-label="Where is it?" className="mt-7 grid gap-3 sm:grid-cols-2">
        {tabs.map(([m, l, h]) => <button key={m} role="radio" aria-checked={mode === m} disabled={!!busy} onClick={() => { setMode(m); setError(""); }} className={`rounded-2xl border p-4 text-left transition-colors ${mode === m ? "border-rose bg-rose/10" : "border-blush/12 hover:border-blush/30"}`}><span className="block font-medium">{l}</span><span className="mt-1 block text-sm text-ash">{h}</span></button>)}
      </div>
      <form onSubmit={submit} className="mt-7 space-y-5">
        {mode === "link" && <Text label="Link to the video" type="url" value={url} onChange={setUrl} placeholder="https://" />}
        {mode === "archive" && <>
          <div className="glass space-y-3 rounded-2xl p-4">
            <p className="text-sm text-ash">Search by the film title below for archive items with an open-license or public-domain claim. Review the original item and verify the exact film and rights in both countries before adding.</p>
            <Button type="button" tone="quiet" onClick={findOpenCopies} busy={searching} disabled={title.trim().length < 2 || !!busy}>Find open copies</Button>
            {searchError && <p role="alert" className="text-rose">{searchError}</p>}
            {candidates && !candidates.length && <p className="text-sm text-ash">No matching open-license claims found. You can still enter a link you have permission to use.</p>}
            {candidates?.map((c) => <div key={c.identifier} className="border-t border-blush/10 pt-3">
              <p className="break-words">{c.title} {c.year && `(${c.year})`}</p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                <a href={`https://archive.org/details/${encodeURIComponent(c.identifier)}`} target="_blank" rel="noreferrer" className="underline text-blush">Review original</a>
                <a href={c.license} target="_blank" rel="noreferrer" className="underline text-ash">Claimed licence</a>
                <Button type="button" tone="quiet" onClick={() => { setUrl(`https://archive.org/details/${c.identifier}`); setRights(false); }}>Use this link</Button>
              </div>
            </div>)}
          </div>
          <Text label="Internet Archive page" value={url} onChange={(v) => { setUrl(v); setRights(false); }} placeholder="https://archive.org/details/…" />
        </>}
        {mode === "provider" && <><label className="block"><span className="mb-1.5 block text-sm text-ash">Service</span><select value={provider} onChange={(e) => setProvider(e.target.value)} className="field">{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><Text label="Video ID or path at that service" value={url} onChange={setUrl} /></>}
        {(mode === "upload" || mode === "local") && (mode === "upload" && !storage ? <p className="glass rounded-2xl p-5 text-ash">File storage is not set up on this server yet. The deployment guide has the steps. “We both have the file” works right now.</p> : picker)}
        <Text label={mode === "archive" ? "Title (leave empty to use theirs)" : "Title"} value={title} onChange={setTitle} required={mode !== "archive"} />
        {mode === "upload" && <label className="flex gap-3"><input type="checkbox" checked={convert} onChange={(e) => setConvert(e.target.checked)} className="mt-1 size-5 accent-rose" /><span>Convert to 240p–1080p<span className="block text-sm text-ash">Needs the conversion worker running. Without this it plays at its original size{file ? ` (${bytes(file.size)} per viewing)` : ""}.</span></span></label>}
        <label className="flex gap-3"><input type="checkbox" required checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1 size-5 accent-rose" /><span>I have the right to {mode === "local" ? "watch this copy" : "stream and share this video"}.</span></label>
        {error && <p role="alert" className="rounded-xl bg-burgundy/35 px-4 py-3 text-blush">{error}</p>}
        {busy === "Uploading" && <div className="h-2 overflow-hidden rounded-full bg-blush/12"><i className="block h-full bg-rose transition-[width]" style={{ width: `${progress * 100}%` }} /></div>}
        <Button busy={!!busy} disabled={mode === "upload" && !storage}>{busy ? `${busy}${busy === "Uploading" ? ` ${Math.round(progress * 100)}%` : ""}` : "Add to our room"}</Button>
      </form>
      {!episode && admin && room.owner_id === meId && <TorrentRequests />}
    </div>
  );
}
function Text({ label, value, onChange, ...p }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange"> & { label: string; onChange: (v: string) => void }) {
  return <label className="block"><span className="mb-1.5 block text-sm text-ash">{label}</span><input required {...p} value={value} onChange={(e) => onChange(e.target.value)} maxLength={2000} className="field" /></label>;
}

