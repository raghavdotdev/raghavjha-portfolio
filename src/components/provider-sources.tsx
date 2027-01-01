"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { probePreparedAddon } from "@/lib/addon-browser-playback";
import type { AddonPreparation } from "@/lib/addon-playback";
import { useRoom } from "./room-provider";
import { useBase } from "./shell";
import { Button } from "./ui";

type Choice = {
  addon:string; providerName:string; choiceId:string; title:string; kind:"torrent"|"direct"; format:string;
  sourceId?:string; editionId?:string; matches:number; qualities:number[]; videoSize?:number;
};
type Unverified = {addon:string;providerName:string;kind:"direct"|"torrent";format:"mp4"|"hls"|"torrent";videoSize?:number};
type Result = { choices:Choice[]; unverified?:Unverified[]; failedProviders:string[]; providerCount:number; incomplete:boolean };
type Props = { tmdb:number; season?:number; episode?:number };
const keyFor = (c:Choice) => c.choiceId;
export function ProviderSources({tmdb,season,episode}:Props) {
  const {room,command,refresh} = useRoom();
  const base = useBase();
  const router = useRouter();
  const [result,setResult] = useState<Result|null>(null);
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState("");
  const [selected,setSelected] = useState("");
  const [rights,setRights] = useState(false);
  const pending = useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  const fields = {type:episode===undefined?"movie":"episode",tmdb:String(tmdb),...(episode===undefined?{}:{season:String(season),episode:String(episode)})};
  const endpoint = `/api/rooms/${room.id}/provider-sources`;
  const choice = result?.choices.find(c=>keyFor(c)===selected);

  async function discover() {
    if (pending.current) return;
    const controller = new AbortController(); pending.current=controller;
    setBusy(true); setStatus("Checking available providers…"); setResult(null); setSelected(""); setRights(false);
    try {
      const reply=await fetch(`${endpoint}?${new URLSearchParams(fields)}`,{cache:"no-store",signal:controller.signal});
      const data=await reply.json();
      if (!reply.ok) throw new Error(data.error || "Could not discover sources.");
      if (controller.signal.aborted) return;
      setResult(data as Result);
      setStatus(data.choices.length ? "Choose a source to prepare for your room." : data.unverified?.length ? "Providers returned candidates, but none are authorized for playback yet." : "No supported sources were returned.");
    } catch(error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error?error.message:"Could not discover sources.");
    } finally {
      if (pending.current===controller) { pending.current=null; if (!controller.signal.aborted) setBusy(false); }
    }
  }
  async function prepare() {
    if (!choice || pending.current || (choice.editionId && !rights)) return;
    const controller = new AbortController(); pending.current=controller;
    setBusy(true); setStatus("Rechecking selected source and preparing playback…");
    try {
      const reply=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,
        body:JSON.stringify({...fields,addon:choice.addon,choiceId:choice.choiceId,sourceId:choice.sourceId,editionId:choice.editionId,rights:choice.editionId?rights:undefined})});
      const data=await reply.json();
      if (!reply.ok) throw new Error(data.error || "Playback preparation failed.");
      const prepared=data as {sourceId:string;prepared:AddonPreparation};
      if (!prepared.sourceId || (choice.sourceId && prepared.sourceId!==choice.sourceId)) throw new Error("The selected source changed. Refresh results.");
      if (prepared.prepared.kind==="direct") setStatus("Checking playback in this browser…");
      const selectedHeight=await probePreparedAddon(prepared.sourceId,prepared.prepared,controller.signal);
      controller.signal.throwIfAborted();
      await refresh("sources");
      controller.signal.throwIfAborted();
      setStatus("Opening synchronized playback…");
      if (!await command("load",{source:prepared.sourceId})) throw new Error("The room could not load this source. Try again.");
      const qualityKey="afterhours:provider-quality:"+prepared.sourceId;
      if (selectedHeight!==undefined) sessionStorage.setItem(qualityKey,String(selectedHeight));
      else sessionStorage.removeItem(qualityKey);
      if (!controller.signal.aborted) router.push(`${base}/watch?play=1`);
    } catch(error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error?error.message:"Playback preparation failed.");
    } finally {
      if (pending.current===controller) { pending.current=null; if (!controller.signal.aborted) setBusy(false); }
    }
  }

  return <section className="mt-5 space-y-3 rounded-2xl border border-blush/12 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-lg text-cream">Provider sources</h3>
      <Button tone="quiet" type="button" busy={busy && !result} disabled={busy} onClick={()=>void discover()}>{result?"Refresh sources":"Find sources"}</Button>
    </div>
    <p role="status" aria-live="polite" className="text-sm text-ash">{status}</p>
    {result && <>
      {result.failedProviders.length>0 && <p className="text-sm text-ash">Could not check: {result.failedProviders.join(", ")}. Other results are still available.</p>}
      {result.incomplete && <p className="text-sm text-ash">Some source checks failed. Refresh to retry.</p>}
      {result.providerCount===0 && <p className="text-sm text-ash">No providers are enabled in this room.</p>}
      {result.choices.length>0 && <fieldset disabled={busy} className="space-y-2">
        <legend className="sr-only">Select a provider source</legend>
        {result.choices.map(c=><label key={keyFor(c)} className="flex cursor-pointer items-start gap-3 rounded-xl border border-blush/12 p-3">
          <input type="radio" name={`provider-source-${tmdb}-${season}-${episode}`} checked={selected===keyFor(c)} onChange={()=>{setSelected(keyFor(c));setRights(false);}} className="mt-1"/>
          <span className="min-w-0"><span className="block text-cream">{c.title}</span>
          <span className="block text-sm text-ash">{c.providerName} · {c.kind==="torrent"?"Progressive video":c.format.toUpperCase()}{c.editionId?" · Published edition":""}{c.qualities.length?` · ${c.qualities.map(h=>h+"p").join(", ")}`:""}{c.videoSize?` · ${(c.videoSize/1_000_000).toFixed(0)} MB`:""}</span></span>
        </label>)}
      </fieldset>}
      {Boolean(result.unverified?.length) && <details className="rounded-xl border border-blush/12 p-3">
        <summary className="cursor-pointer text-sm text-ash">{result.unverified!.length} unverified provider candidate(s)</summary>
        <p className="mt-2 text-sm text-ash">These candidates are not playable until the media has been independently verified and published or linked to your room. Refresh after registration to see eligible matches.</p>
        <ul className="mt-2 space-y-1 text-sm text-ash">
          {result.unverified!.map((c,i)=><li key={c.addon+":"+i}>{c.providerName} · {c.format.toUpperCase()}{c.videoSize ? " · "+(c.videoSize/1_000_000).toFixed(0)+" MB" : ""}</li>)}
        </ul>
      </details>}
      {choice?.editionId && <label className="flex items-start gap-2 text-sm text-ash"><input type="checkbox" checked={rights} disabled={busy} onChange={e=>setRights(e.target.checked)} className="mt-1"/>I have permission to stream this published edition in our room.</label>}
      {result.choices.length>0 && <Button type="button" busy={busy} disabled={!choice || Boolean(choice.editionId && !rights)} onClick={()=>void prepare()}><Play size={16}/>Prepare and play together</Button>}
    </>}
  </section>;
}
