"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { probeLink, probeVideo } from "@/lib/probe";
import type { Playable } from "@/lib/types";
import { useRoom } from "./room-provider";
import { useBase } from "./shell";
import { Button } from "./ui";

type SavedAddon = { id: string; name: string; active: boolean; builtIn?: boolean };
type Result = { configured: number; addons: SavedAddon[] };
export function AddonManager({ room }: { room: string }) {
  const { sources, command } = useRoom();
  const router = useRouter();
  const base = useBase();
  const [sourceId, setSourceId] = useState("");
  const [preview, setPreview] = useState<{addon:string;sourceId:string;matches:{kind:string;format?:string;metadata:{name?:string;description?:string;filename?:string;videoSize?:number}}[]}|null>(null);
  const candidates = sources.filter(s=>s.status==="ready" && (s.provider==="reviewed_torrent" || (["direct","managed"].includes(s.provider) && s.tmdb_id && (s.media_type==="movie" || (s.media_type==="tv" && s.season_number!=null && s.episode_number!=null)))));
  const [link, setLink] = useState("");
  const [rights, setRights] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const endpoint = `/api/admin/addons?room=${encodeURIComponent(room)}`;
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: abort.signal })
      .then(async r => { const data = await r.json(); if (!r.ok) throw new Error(data.error); setResult(data); })
      .catch((e: Error) => { if (e.name !== "AbortError") setStatus(e.message || "Could not load add-ons."); });
    return () => abort.abort();
  }, [endpoint, version]);

  async function checkLink() {
    if (busy || !link.trim()) return;
    setBusy(true); setStatus("");
    try {
      const r = await fetch("/api/admin/addons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "check", room, link }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setStatus(`${d.name} is approved and its manifest verified. Nothing has been saved yet.`);
    } catch (e) { setStatus(e instanceof Error ? e.message : "Could not check the link."); }
    finally { setBusy(false); }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setStatus("");
    try {
      const r = await fetch("/api/admin/addons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "register", room, link, rights }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setLink(""); setRights(false); setStatus(`${d.name} saved to this room. Playback is not enabled automatically.`);
      setVersion(v => v + 1);
    } catch (e) { setStatus(e instanceof Error ? e.message : "Could not save the add-on."); }
    finally { setBusy(false); }
  }

  async function checkSource(id: string) {
    if (busy || !sourceId) return;
    setBusy(true); setStatus(""); setPreview(null);
    try {
      const r = await fetch("/api/admin/addons/preview",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({room,addon:id,source:sourceId})});
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setPreview({...d,addon:id});
    } catch(e) { setStatus(e instanceof Error ? e.message : "Could not check provider response."); }
    finally {setBusy(false);}
  }
  async function prepareAndPlay() {
    if (!preview || busy || !preview.matches.length) return;
    setBusy(true);setStatus("Preparing the authorized source…");
    try {
      const r=await fetch("/api/admin/addons/preview",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({room,addon:preview.addon,source:preview.sourceId,action:"prepare"})});
      const d=await r.json();
      if(!r.ok)throw new Error(d.error);
      if(d.sourceId!==preview.sourceId)throw new Error("The source changed; test the response again.");
      if(d.prepared.kind==="direct"){
        setStatus("Checking video compatibility in this browser…");
        // Use the regular room-authorized resolver, not a URL supplied by the add-on.
        const reply=await fetch(`/api/sources/${d.sourceId}`,{cache:"no-store"});
        if(!reply.ok)throw new Error("The existing authorized video is unavailable.");
        const actual=await reply.json() as Playable;
        const url=d.prepared.variantIndex===undefined?actual.url:actual.variants[d.prepared.variantIndex]?.url;
        if(!url || actual.kind!==d.prepared.playback)throw new Error("The source changed; test the response again.");
        if(actual.kind==="mp4"){
          const info=await probeVideo(url);
          if(!info.seekable || !Number.isFinite(info.duration) || info.duration<=0 || !info.height)throw new Error("This video is not seekable or playable in this browser.");
        }else await probeLink(url,true);
      }
      setStatus("Source prepared. Opening synchronized playback…");
      if(!await command("load",{source:preview.sourceId}))throw new Error("The room could not load this source. Try again.");
      router.push(`${base}/watch?play=1`);
    }catch(e){setStatus(e instanceof Error ? e.message : "Could not prepare source; try again.");}
    finally{setBusy(false);}
  }

  async function remove(id: string) {
    if (busy) return;
    setBusy(true); setStatus("");
    try {
      const r = await fetch(`${endpoint}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setStatus("Add-on removed."); setPreview(null); setVersion(v => v + 1);
    } catch (e) { setStatus(e instanceof Error ? e.message : "Could not remove the add-on."); }
    finally { setBusy(false); }
  }

  return <div className="mt-7 border-t border-blush/12 pt-6">
    <h3 className="mb-2 text-xl">Streaming add-ons</h3>
    <p className="text-sm text-ash">The built-in provider is ready to test with your existing media sources. You can also add other operator-configured services.</p>
    {result?.configured === 0 && <p className="mt-3 text-sm text-ash">No providers have been approved on this server yet. You can submit a link to check its approval status.</p>}
    {result && result.configured > result.addons.filter(a=>a.builtIn).length && <form className="mt-4 space-y-3" onSubmit={add}>
      <label className="block"><span className="mb-1 block text-sm text-ash">Add-on manifest link</span><input type="text" inputMode="url" className="field" placeholder="HTTPS or Stremio manifest link" value={link} onChange={e => { setLink(e.target.value); setStatus(""); }} disabled={busy} maxLength={2000} required /></label>
      <Button type="button" tone="quiet" disabled={busy || !link.trim()} onClick={() => void checkLink()}>Check manifest link</Button>
      <label className="flex items-start gap-2 text-sm text-ash"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} required className="mt-1" />I have permission to use this provider and its media.</label>
      <Button busy={busy} disabled={!link.trim() || !rights}>Add approved add-on</Button>
    </form>}
    <p role="status" aria-live="polite" className="mt-3 text-sm text-ash">{status}</p>
    {result?.addons.some(a=>a.active) && <label className="mt-4 block text-sm text-ash">Authorized source to test
      <select className="field mt-1" value={sourceId} disabled={busy} onChange={e=>{setSourceId(e.target.value);setPreview(null);}}>
        <option value="">Choose an existing source</option>
        {candidates.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
      </select>
    </label>}
    <div className="mt-3 space-y-2">
      {result?.addons.map(a => <div key={a.id} className="flex items-center justify-between gap-3 border-t border-blush/12 py-3">
        <div><p>{a.name}</p><p className="text-xs text-ash">{a.builtIn ? "Built-in · no registration needed" : a.active ? "Saved · media approval required" : "No longer server-approved"}</p></div>
        <div className="flex flex-wrap gap-2">
          {a.active && <Button type="button" tone="quiet" disabled={busy || !sourceId} onClick={()=>void checkSource(a.id)}>Test response</Button>}
          {!a.builtIn && <Button type="button" tone="quiet" disabled={busy} onClick={() => void remove(a.id)}>Remove</Button>}
        </div>
      </div>)}
    </div>
    {preview && <div className="mt-3 rounded-xl border border-blush/12 p-4 text-sm">
      <p role="status">{preview.matches.length ? `${preview.matches.length} candidate match(es)` : "No matching authorized streams returned."}</p>
      {preview.matches.map((m,i)=><div key={i} className="mt-2 text-ash"><p>{m.kind==="torrent"?"Reviewed torrent":m.format?.toUpperCase() || "Direct video"}{m.metadata.name ? " · "+m.metadata.name : ""}</p>
        {m.metadata.description && <p className="break-words">{m.metadata.description}</p>}{m.metadata.filename && <p className="break-all">{m.metadata.filename}</p>}
      </div>)}
      {preview.matches.length>0 && <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" busy={busy} onClick={()=>void prepareAndPlay()}>Prepare and play together</Button>
        <Link className="text-blush underline" href={`${base}/film/${preview.sourceId}`}>View existing source</Link>
      </div>}
    </div>}
  </div>;
}

