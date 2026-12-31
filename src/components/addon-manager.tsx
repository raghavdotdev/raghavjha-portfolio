"use client";
import { useEffect, useState } from "react";
import { Button } from "./ui";

type SavedAddon = { id: string; name: string; active: boolean };
type Result = { configured: number; addons: SavedAddon[] };
export function AddonManager({ room }: { room: string }) {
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

  async function remove(id: string) {
    if (busy) return;
    setBusy(true); setStatus("");
    try {
      const r = await fetch(`${endpoint}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setStatus("Add-on removed."); setVersion(v => v + 1);
    } catch (e) { setStatus(e instanceof Error ? e.message : "Could not remove the add-on."); }
    finally { setBusy(false); }
  }

  return <div className="mt-7 border-t border-blush/12 pt-6">
    <h3 className="mb-2 text-xl">Approved add-ons</h3>
    <p className="text-sm text-ash">Add an administrator-approved Stremio manifest to this room. Only services authorized by the server operator are accepted.</p>
    {result?.configured === 0 && <p className="mt-3 text-sm text-ash">No providers have been approved on this server yet. You can submit a link to check its approval status.</p>}
    <form className="mt-4 space-y-3" onSubmit={add}>
      <label className="block"><span className="mb-1 block text-sm text-ash">Add-on manifest link</span><input type="text" inputMode="url" className="field" placeholder="HTTPS or Stremio manifest link" value={link} onChange={e => { setLink(e.target.value); setStatus(""); }} disabled={busy} maxLength={2000} required /></label>
      <Button type="button" tone="quiet" disabled={busy || !link.trim()} onClick={() => void checkLink()}>Check manifest link</Button>
      <label className="flex items-start gap-2 text-sm text-ash"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} required className="mt-1" />I have permission to use this provider and its media.</label>
      <Button busy={busy} disabled={!link.trim() || !rights}>Add approved add-on</Button>
    </form>
    <p role="status" aria-live="polite" className="mt-3 text-sm text-ash">{status}</p>
    <div className="mt-3 space-y-2">
      {result?.addons.map(a => <div key={a.id} className="flex items-center justify-between gap-3 border-t border-blush/12 py-3">
        <div><p>{a.name}</p><p className="text-xs text-ash">{a.active ? "Saved · media approval required" : "No longer server-approved"}</p></div>
        <Button type="button" tone="quiet" disabled={busy} onClick={() => void remove(a.id)}>Remove</Button>
      </div>)}
    </div>
  </div>;
}
