"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { bytes } from "@/lib/format";
import { labelLevels } from "@/lib/quality";
import { supabase } from "@/lib/supabase/client";
import type { Rendition } from "@/lib/types";
import { useRoom } from "./room-provider";
import { useBase, useFeatures } from "./shell";
import { Button } from "./ui";

type Mode = "link" | "archive" | "upload" | "local" | "provider";
type Probe = { duration: number | null; renditions: Rendition[]; height: number | null };

function probeVideo(src: string): Promise<{ duration: number; height: number }> {
  return new Promise((ok, no) => {
    const v = document.createElement("video");
    const end = (f: () => void) => { clearTimeout(t); v.onloadedmetadata = v.onerror = null; f(); v.removeAttribute("src"); v.load(); };
    const t = setTimeout(() => end(() => no(new Error("That link took too long to answer."))), 25_000);
    v.preload = "metadata"; v.muted = true;
    v.onloadedmetadata = () => end(() => ok({ duration: v.duration, height: v.videoHeight }));
    v.onerror = () => end(() => no(new Error("Your browser cannot play that. Check the link opens a video and allows playback on other sites.")));
    v.src = src;
  });
}
/** Loads the real stream before saving anything, so nothing unplayable gets into the room. */
async function probeLink(url: string, hls: boolean): Promise<Probe> {
  if (!hls) {
    const { duration, height } = await probeVideo(url);
    const size = await fetch(url, { method: "HEAD" }).then((r) => Number(r.headers.get("content-length")) || 0, () => 0);
    return { duration, height, renditions: size ? [{ height: labelLevels([{ width: 0, height }])[0], kbps: Math.round((size * 8) / duration / 1000), bytes: size }] : [] };
  }
  const Hls = (await import("hls.js")).default;
  if (!Hls.isSupported()) { const { duration, height } = await probeVideo(url); return { duration, height, renditions: [] }; }
  return new Promise((ok, no) => {
    const h = new Hls({ autoStartLoad: false });
    const v = document.createElement("video");
    const end = (f: () => void) => { clearTimeout(t); h.destroy(); f(); };
    const t = setTimeout(() => end(() => no(new Error("That stream took too long to answer."))), 25_000);
    h.on(Hls.Events.MANIFEST_PARSED, () => { h.startLevel = 0; h.startLoad(); });
    h.on(Hls.Events.LEVEL_LOADED, (_, d) => {
      if (d.details.live) { end(() => no(new Error("Live streams cannot be paused together. Use a finished video."))); return; }
      const labels = labelLevels(h.levels);
      const renditions = h.levels.map((l, i) => ({ height: labels[i], kbps: Math.round((l.averageBitrate || l.bitrate) / 1000) })).filter((r) => r.kbps > 0);
      end(() => ok({ duration: d.details.totalduration, height: null, renditions }));
    });
    h.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) end(() => no(new Error("That stream could not be opened. It may be offline, or not allow other sites."))); });
    h.loadSource(url); h.attachMedia(v);
  });
}

export function AddFilm({ title: t0, year, tmdb, type }: { title: string; year: number | null; tmdb: number | null; type: "movie" | "tv" }) {
  const { room, meId, refresh } = useRoom();
  const { storage, providers } = useFeatures();
  const router = useRouter();
  const base = useBase();
  const [mode, setMode] = useState<Mode>("link");
  const [title, setTitle] = useState(t0);
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [convert, setConvert] = useState(true);
  const [provider, setProvider] = useState(providers[0]?.id ?? "");
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);

  async function save(row: Record<string, unknown>) {
    const id = crypto.randomUUID();
    const { error } = await supabase().from("media_sources").insert({
      id, room_id: room.id, uploaded_by: meId, rights_confirmed: true, title: title.trim(), year, status: "ready", license: "Shared with permission",
      ...(tmdb ? { tmdb_id: tmdb, media_type: type } : {}), ...row,
    });
    if (error) throw new Error("That could not be saved to your room.");
    await refresh("sources");
    router.push(`${base}/film/${id}`);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(""); setProgress(0);
    try {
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
        const r = await fetch("/api/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room: room.id, title, filename: file.name, type: file.type, size: file.size, rights: true }) });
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
    ["archive", "Internet Archive", "Thousands of public-domain films. Paste the page link."],
    ["local", "We both have the file", "Each opens their own copy. No upload, no data, perfect sync."],
    ["upload", "Upload a file", "Stored privately for your room and converted to small sizes."],
    ...(providers.length ? [["provider", "Streaming service", "A provider set up on this server."] as [Mode, string, string]] : []),
  ];
  const picker = <label className="block"><span className="mb-1.5 block text-sm text-ash">Video file</span><input type="file" accept="video/*,.mkv" required onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[._]+/g, " ").slice(0, 200)); }} className="field file:mr-4 file:rounded-full file:border-0 file:bg-blush/15 file:px-4 file:py-1.5 file:text-cream" />{file && <span className="mt-1 block text-sm text-ash">{bytes(file.size)}</span>}</label>;
  return (
    <div className="max-w-3xl pt-6">
      <h1 className="text-5xl">Add a film</h1>
      <div role="radiogroup" aria-label="Where is it?" className="mt-7 grid gap-3 sm:grid-cols-2">
        {tabs.map(([m, l, h]) => <button key={m} role="radio" aria-checked={mode === m} disabled={!!busy} onClick={() => { setMode(m); setError(""); }} className={`rounded-2xl border p-4 text-left transition-colors ${mode === m ? "border-rose bg-rose/10" : "border-blush/12 hover:border-blush/30"}`}><span className="block font-medium">{l}</span><span className="mt-1 block text-sm text-ash">{h}</span></button>)}
      </div>
      <form onSubmit={submit} className="mt-7 space-y-5">
        {mode === "link" && <Text label="Link to the video" type="url" value={url} onChange={setUrl} placeholder="https://" />}
        {mode === "archive" && <Text label="Internet Archive page" value={url} onChange={setUrl} placeholder="https://archive.org/details/…" />}
        {mode === "provider" && <><label className="block"><span className="mb-1.5 block text-sm text-ash">Service</span><select value={provider} onChange={(e) => setProvider(e.target.value)} className="field">{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><Text label="Video ID or path at that service" value={url} onChange={setUrl} /></>}
        {(mode === "upload" || mode === "local") && (mode === "upload" && !storage ? <p className="glass rounded-2xl p-5 text-ash">File storage is not set up on this server yet. The deployment guide has the steps. “We both have the file” works right now.</p> : picker)}
        <Text label={mode === "archive" ? "Title (leave empty to use theirs)" : "Title"} value={title} onChange={setTitle} required={mode !== "archive"} />
        {mode === "upload" && <label className="flex gap-3"><input type="checkbox" checked={convert} onChange={(e) => setConvert(e.target.checked)} className="mt-1 size-5 accent-rose" /><span>Convert to 240p–1080p<span className="block text-sm text-ash">Needs the conversion worker running. Without this it plays at its original size{file ? ` (${bytes(file.size)} per viewing)` : ""}.</span></span></label>}
        <label className="flex gap-3"><input type="checkbox" required checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1 size-5 accent-rose" /><span>I have the right to {mode === "local" ? "watch this copy" : "stream and share this video"}.</span></label>
        {error && <p role="alert" className="rounded-xl bg-burgundy/35 px-4 py-3 text-blush">{error}</p>}
        {busy === "Uploading" && <div className="h-2 overflow-hidden rounded-full bg-blush/12"><i className="block h-full bg-rose transition-[width]" style={{ width: `${progress * 100}%` }} /></div>}
        <Button busy={!!busy} disabled={mode === "upload" && !storage}>{busy ? `${busy}${busy === "Uploading" ? ` ${Math.round(progress * 100)}%` : ""}` : "Add to our room"}</Button>
      </form>
    </div>
  );
}
function Text({ label, value, onChange, ...p }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange"> & { label: string; onChange: (v: string) => void }) {
  return <label className="block"><span className="mb-1.5 block text-sm text-ash">{label}</span><input required {...p} value={value} onChange={(e) => onChange(e.target.value)} maxLength={2000} className="field" /></label>;
}
