"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { useRoom } from "./room-provider";
import { useBase, useFeatures } from "./shell";
import { Button } from "./ui";

const films = [
  { id: "big-buck-bunny", title: "Big Buck Bunny", year: 2008, license: "https://peach.blender.org/about/" },
  { id: "sintel", title: "Sintel", year: 2010, license: "https://durian.blender.org/sharing/" },
  { id: "tears-of-steel", title: "Tears of Steel", year: 2012, license: "https://mango.blender.org/about/" },
] as const;
type LicensedFilm = { id: string; title: string; year: number; license: string; attribution: string };
type Job = { id: string; catalog_id: string; status: string; created_at: string; sourceStatus?: string };
function status(job: Job) {
  if (job.sourceStatus === "ready") return "Ready to watch";
  if (job.sourceStatus === "failed") return "Conversion failed";
  if (job.sourceStatus === "processing") return "Preparing video qualities";
  if (job.status === "submitted") return "Imported – source unavailable";
  if (job.status === "importing") return "Downloading and importing";
  if (job.status === "failed") return "Import failed";
  return "Waiting for download worker";
}

export function TorrentRequests() {
  const { room, sources, refresh } = useRoom();
  const { progressive } = useFeatures();
  const base = useBase();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [licensed, setLicensed] = useState<LicensedFilm[]>([]);
  const [licensedError, setLicensedError] = useState("");
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    let timeout: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const { data, error } = await supabase().from("torrent_requests").select("id,catalog_id,status,created_at").eq("room_id", room.id).order("created_at", { ascending: false }).limit(100);
        if (error) throw error;
        const rows: Job[] = data ?? [];
        const ids = rows.map((j) => j.id);
        const sources = ids.length ? await supabase().from("media_sources").select("id,status").eq("room_id", room.id).in("id", ids) : { data: [], error: null };
        if (sources.error) throw sources.error;
        if (active) {
          setJobs(rows.map((j) => ({ ...j, sourceStatus: (sources.data as { id: string; status: string }[] | null)?.find((s) => s.id === j.id)?.status })));
          setLoadError("");
        }
      } catch { if (active) setLoadError("Import queue is unavailable. Ask the operator to check the database setup."); }
      finally { if (active) timeout = setTimeout(refresh, 5000); }
    }
    void refresh();
    return () => { active = false; clearTimeout(timeout); };
  }, [room.id, version]);

  useEffect(() => {
    if (!progressive) return;
    let active = true;
    const load = async () => {
      const { data, error } = await supabase().from("licensed_stream_editions")
        .select("id,title,year,license,attribution").eq("active", true).order("title").limit(200);
      if (!active) return;
      if (error) { setLicensedError("Licensed editions could not be loaded. Existing open films are still available."); setLicensed([]); }
      else { setLicensed(data ?? []); setLicensedError(""); }
    };
    void load().catch(() => { if (active) setLicensedError("Licensed editions could not be loaded."); });
    return () => { active = false; };
  }, [progressive, room.id, version]);

  async function request(catalog: string) {
    if (!rights || busy) return;
    setError(""); setBusy(catalog);
    try {
      const { error } = await supabase().rpc("request_catalog_torrent", { p_room: room.id, p_catalog: catalog, p_rights: rights });
      if (error) throw error;
      setRights(false); setVersion((v) => v + 1);
    } catch { setError("Could not request this film. Only a confirmed administrator who owns this room can import."); }
    finally { setBusy(""); }
  }
  async function addProgressive(catalog: string) {
    if (!progressive || !rights || busy) return;
    setBusy("stream:" + catalog); setError("");
    try {
      const { error } = await supabase().rpc("add_reviewed_stream", { p_room: room.id, p_catalog: catalog, p_rights: rights });
      if (error) throw error;
      await refresh("sources");
      setRights(false);
    } catch { setError("Could not add the progressive source. Verify your administrator access and database migration."); }
    finally { setBusy(""); }
  }
  return <section className="mt-8 space-y-4 rounded-2xl border border-blush/12 p-5">
    <h2 className="text-2xl">Torrent library</h2>
    <p className="text-sm text-ash">{progressive ? "Reviewed open films. Try progressive playback (original quality or experimental conversion), or import for adaptive qualities and reliable seeking." : "Reviewed open films. The private worker downloads and converts each film before it becomes playable in your room."}</p>
    <label className="flex gap-3"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1 size-5 accent-rose" /><span>I have permission to stream, share and upload this film to peers.</span></label>
    {loadError && <p role="alert" className="text-rose">{loadError}</p>}
    {error && <p role="alert" className="text-rose">{error}</p>}
    {licensedError && <p role="status" className="text-sm text-ash">{licensedError}</p>}
    {progressive && licensed.map(film => {
      const live = sources.find(s => s.provider === "reviewed_torrent" && s.room_id === room.id && s.ref === film.id);
      return <div key={film.id} className="border-t border-blush/12 py-3 space-y-2">
        <p className="font-medium">{film.title} ({film.year})</p>
        <p className="text-sm text-ash">{film.license} · {film.attribution}</p>
        {live ? <Link className="text-blush underline" href={`${base}/film/${live.id}`}>Watch progressively</Link> :
          <Button type="button" tone="quiet" busy={busy === "stream:" + film.id} disabled={!rights || !!busy} onClick={() => addProgressive(film.id)}>Add progressive source</Button>}
      </div>;
    })}
    {films.map((film) => {
      const job = jobs.find((j) => j.catalog_id === film.id);
      const live = sources.find(s => s.provider === "reviewed_torrent" && s.room_id === room.id && s.ref === film.id);
      return <div key={film.id} className="border-t border-blush/12 py-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-medium">{film.title} ({film.year})</p><a href={film.license} className="text-sm text-ash underline" target="_blank" rel="noreferrer">CC BY 3.0 · licence and credits</a></div>
          {job?.sourceStatus === "ready" ? <Link className="text-blush underline" href={`${base}/film/${job.id}`}>Watch together</Link> :
            <Button type="button" tone="quiet" busy={busy === film.id} disabled={!rights || !!busy || !!loadError || (!!job && job.status !== "failed")} onClick={() => request(film.id)}>{job?.status === "failed" ? "Retry import" : "Request import"}</Button>}
        </div>
        {progressive && <div className="flex flex-wrap items-center gap-3">
          {live ? <Link className="text-blush underline" href={`${base}/film/${live.id}`}>Watch progressively</Link> :
            <Button type="button" tone="quiet" busy={busy === "stream:" + film.id} disabled={!rights || !!busy} onClick={() => addProgressive(film.id)}>Add progressive source</Button>}
          <span className="text-xs text-ash">Direct or converted quality · depends on peer availability and codec</span>
        </div>}
        {job && <p role="status" className="text-sm text-ash">{status(job)}</p>}
      </div>;
    })}
  </section>;
}

