"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { secureSeat, signOut } from "@/app/actions";
import { resetUsage, setData, totalUsed, useData } from "@/lib/data-usage";
import { bytes, validTimeZone } from "@/lib/format";
import { supabase } from "@/lib/supabase/client";
import { AvatarPicker, Field, Status } from "./auth-forms";
import { useRoom } from "./room-provider";
import { PauseSwitch } from "./theater";
import { useBase, useFeatures } from "./shell";
import { InviteLink, useInvite } from "./tonight";
import { StremioPanel } from "./stremio-panel";
import { AddonManager } from "./addon-manager";
import { Button, Dialog, Person, Switch } from "./ui";
import { btn } from "./ui-classes";

const Card = ({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) => <section id={id} className="scroll-mt-24 border-t border-blush/12 py-8 md:grid md:grid-cols-[14rem_1fr] md:gap-10"><h2 className="mb-5 text-2xl">{title}</h2><div className="max-w-xl">{children}</div></section>;

export function Us() {
  const { me, partner, partnerPresence, room, meId, guest, email, refresh, toast } = useRoom();
  const { admin } = useFeatures();
  const base = useBase();
  const d = useData();
  const owner = room.owner_id === meId;
  const { link, setToken } = useInvite();
  const [name, setName] = useState(me.display_name);
  const [avatar, setAvatar] = useState(me.avatar);
  const [tz, setTz] = useState(me.time_zone);
  const [roomName, setRoomName] = useState(room.name);
  const [ask, setAsk] = useState<null | "rotate" | "partner" | "room">(null);
  const [seat, seatAct, seatBusy] = useActionState(secureSeat, null);
  const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [me.time_zone];
  const db = supabase();

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!validTimeZone(tz)) { toast("That time zone is not recognised.", "bad"); return; }
    const { error } = await db.from("profiles").update({ display_name: name.trim(), avatar, time_zone: tz }).eq("id", meId);
    toast(error ? "Your profile did not save." : "Profile saved.", error ? "bad" : "info");
    await refresh("members");
  }
  async function confirm() {
    if (ask === "room") {
      const { error } = await db.from("rooms").delete().eq("id", room.id);
      if (error) toast("The room was not deleted.", "bad");
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- drops the deleted room's live connection
      else location.assign("/");
    }
    else {
      const { data, error } = ask === "rotate" ? await db.rpc("rotate_invite", { p_room: room.id }) : await db.rpc("remove_partner", { p_room: room.id });
      if (error) toast("That did not work. Try again.", "bad");
      else {
        if (ask === "rotate") setToken(data as string);
        else { const r = await db.from("room_invites").select("token").eq("room_id", room.id).single(); setToken(r.data?.token ?? null); await refresh("members"); }
        toast(ask === "rotate" ? "New link ready. The old one no longer works." : "Seat freed, and the link was replaced.");
      }
    }
    setAsk(null);
  }
  const used = totalUsed(d), pct = Math.min(100, (used / (d.budgetMB * 1e6)) * 100);
  return (
    <div className="pt-6">
      <h1 className="mb-8 text-5xl">Settings</h1>
      <Card title="You">
        <form onSubmit={saveProfile} className="space-y-5">
          <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
          <AvatarPicker value={avatar} onChange={setAvatar} />
          <label className="block"><span className="mb-1.5 block text-sm text-ash">Time zone</span><input value={tz} onChange={(e) => setTz(e.target.value)} list="zones" className="field" /><datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist></label>
          <Button>Save profile</Button>
        </form>
      </Card>
      <Card title="Data on this device" id="data">
        <p className="flex items-baseline justify-between"><span className="font-title text-3xl tabular-nums">{bytes(used)}</span><span className="text-ash">of {bytes(d.budgetMB * 1e6)}</span></p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-blush/12" role="progressbar" aria-label="Data budget used" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i className="block h-full rounded-full bg-rose" style={{ width: `${pct}%` }} /></div>
        <p className="mt-2 text-sm text-ash">Video {bytes(d.video)}, calls {bytes(d.voice)}, everything else {bytes(d.other)}{d.since > 0 && `, since ${new Date(d.since).toLocaleDateString()}`}</p>
        <div className="mt-3"><Switch checked={d.lowData} onChange={(lowData) => setData({ lowData })} label="Low-data mode" hint="Video at 360p or below, smaller posters, shorter preloading" /></div>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <Field label="Budget (MB)" type="number" min={50} max={1000000} step={50} inputMode="numeric" defaultValue={d.budgetMB} key={d.budgetMB} onBlur={(e) => { const n = Number(e.target.value); if (n >= 50) setData({ budgetMB: Math.round(n), dismissed: 0 }); else e.target.value = String(d.budgetMB); }} />
          <Field label="Warn me at (%)" defaultValue={d.warnAt.join(", ")} key={d.warnAt.join()} onBlur={(e) => { const w = [...new Set(e.target.value.split(/[^\d]+/).map(Number).filter((n) => n > 0 && n <= 100))].sort((a, b) => a - b); setData({ warnAt: w, dismissed: 0 }); }} />
        </div>
        <Button tone="quiet" className="mt-5" onClick={resetUsage}>Start counting from zero</Button>
        <p className="mt-3 text-sm text-smoke">Estimated by the app. Streaming video is measured; MP4 video is worked out from its bitrate. Your carrier&apos;s number is the one that counts.</p>
      </Card>
      <Card title="Our room">
        <form className="flex items-end gap-3" onSubmit={async (e) => { e.preventDefault(); const { error } = await db.from("rooms").update({ name: roomName.trim() }).eq("id", room.id); toast(error ? "The name did not save." : "Room renamed.", error ? "bad" : "info"); await refresh("room"); }}>
          <div className="flex-1"><Field label="Room name" value={roomName} onChange={(e) => setRoomName(e.target.value)} maxLength={60} required /></div><Button tone="quiet" className="mb-0.5">Rename</Button>
        </form>
        <div className="mt-3"><PauseSwitch /></div>
        <h3 className="mb-1 mt-5 text-lg">Invitation link</h3>
        <p className="mb-3 text-sm text-ash">{partner ? "Works as a key: opening it again on a new phone returns a guest to their seat. Keep it between the two of you." : "Send it to one person. It fills the second seat."}</p>
        <InviteLink link={link} />
        {owner && <Button tone="ghost" className="-ml-4 mt-2" onClick={() => setAsk("rotate")}>Replace this link</Button>}
        {partner && <div className="mt-6 flex items-center justify-between gap-4"><Person profile={partner} presence={partnerPresence} />{owner && <Button tone="ghost" onClick={() => setAsk("partner")}>Free this seat</Button>}</div>}
      </Card>
      {admin && <Card title="Media sources" id="sources"><p className="mb-4 text-ash">Link films from the catalogue to MP4 or HLS videos you are allowed to stream. Only you can see this.</p><Link href={`${base}/sources`} className={btn("quiet")}>Manage sources</Link></Card>}
      <Card title="External integrations" id="integrations"><StremioPanel />{admin && <AddonManager room={room.id} />}</Card>
      <Card title="Your account">
        {guest ? <form action={seatAct} className="space-y-4"><p className="text-ash">You joined as a guest. Add an email and you can sign in from any device, even without the link.</p><Field label="Email" name="email" type="email" autoComplete="email" required /><Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} required /><Status state={seat} /><Button busy={seatBusy}>Keep my seat</Button></form>
          : <><p className="mb-4 text-ash">Signed in as {email}</p><form action={signOut}><Button tone="quiet">Sign out</Button></form></>}
        {owner && <Button tone="ghost" className="-ml-4 mt-6 text-rose" onClick={() => setAsk("room")}>Delete this room</Button>}
      </Card>
      <Dialog open={ask !== null} onClose={() => setAsk(null)} title={ask === "room" ? `Delete ${room.name}?` : ask === "partner" ? `Free ${partner?.display_name}'s seat?` : "Replace the link?"}>
        <p className="text-ash">{ask === "room" ? "Your chat, history, watchlist and plans go with it. This cannot be undone." : ask === "partner" ? "They lose access straight away. Whoever joins next can read the room's chat." : "The current link stops working. Nobody already in the room is affected."}</p>
        <div className="mt-6 flex gap-3"><Button tone={ask === "rotate" ? "primary" : "danger"} onClick={confirm}>{ask === "room" ? "Delete room" : ask === "partner" ? "Free the seat" : "Replace link"}</Button><Button tone="quiet" onClick={() => setAsk(null)}>Cancel</Button></div>
      </Dialog>
    </div>
  );
}
