"use client";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { CalendarHeart, Clapperboard, Compass, ListVideo, MessageCircle, Mic, MicOff, Phone, PhoneOff, Plus, Settings2, Video, VideoOff, WifiOff } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { bytes } from "@/lib/format";
import { activeWarning, setData, totalUsed, useData } from "@/lib/data-usage";
import { Chat } from "./chat";
import { useRoom } from "./room-provider";
import { Button, Dialog, IconButton, Mark, Person } from "./ui";
import { btn } from "./ui-classes";

export type Features = { admin: boolean; tmdb: boolean; storage: boolean; progressive: boolean; providers: { id: string; name: string; kind: "hls" | "mp4" }[] };
const FeatureContext = createContext<Features>({ admin: false, tmdb: false, storage: false, progressive: false, providers: [] });
export const useFeatures = () => useContext(FeatureContext);
export const useBase = () => `/room/${useRoom().room.id}`;

const NAV = [
  { href: "", label: "Tonight", icon: Clapperboard }, { href: "/browse", label: "Browse", icon: Compass },
  { href: "/watchlist", label: "Watchlist", icon: ListVideo }, { href: "/plan", label: "Plan", icon: CalendarHeart },
];

export function Shell({ features, children }: { features: Features; children: React.ReactNode }) {
  const room = useRoom();
  const path = usePathname();
  const base = `/room/${room.room.id}`;
  const theater = path === `${base}/watch`;
  const [chat, setChat] = useState(false);
  const { setChatOpen } = room;
  useEffect(() => { setChatOpen(chat || theater); }, [chat, theater, setChatOpen]);

  return (
    <FeatureContext.Provider value={features}>
      <MotionConfig reducedMotion="user">
        {!theater && (
          <header className="sticky top-0 z-30 bg-gradient-to-b from-ink via-ink/85 to-transparent pb-4 pt-[env(safe-area-inset-top)]">
            <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:px-8">
              <Link href={base} className="mr-auto flex min-w-0 items-center gap-3 md:mr-6"><Mark size={24} /><span className="truncate font-title text-lg">{room.room.name}</span></Link>
              <nav aria-label="Main" className="mr-auto hidden gap-1 md:flex">
                {NAV.map((n) => { const on = path === base + n.href; return (
                  <Link key={n.label} href={base + n.href} aria-current={on ? "page" : undefined} className={`rounded-full px-4 py-2.5 text-[0.95rem] transition-colors ${on ? "bg-blush/12 text-cream" : "text-ash hover:text-cream"}`}>{n.label}</Link>
                ); })}
              </nav>
              {room.partner && <span className="mr-2 hidden lg:block"><Person profile={room.partner} presence={room.partnerPresence} /></span>}
              <CallButton />
              <IconButton label={room.unread ? `Chat, ${room.unread} new` : "Chat"} onClick={() => setChat(true)}><MessageCircle size={20} />{room.unread > 0 && <Badge n={room.unread} />}</IconButton>
              <Link href={`${base}/add`} aria-label="Add a film" title="Add a film" className="hidden size-11 place-items-center rounded-full text-cream/85 hover:bg-blush/12 md:grid"><Plus size={21} /></Link>
              <Link href={`${base}/us`} aria-label="Settings" title="Settings" className="grid size-11 place-items-center rounded-full text-cream/85 hover:bg-blush/12"><Settings2 size={20} /></Link>
            </div>
          </header>
        )}
        <main className={theater ? "" : "mx-auto max-w-7xl px-4 pb-36 sm:px-8 md:pb-24"}>{children}</main>
        {!theater && (
          <nav aria-label="Main" className="glass fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 grid grid-cols-5 rounded-3xl md:hidden">
            {[...NAV, { href: "/add", label: "Add", icon: Plus }].map((n) => { const on = path === base + n.href; return (
              <Link key={n.label} href={base + n.href} aria-current={on ? "page" : undefined} className={`flex flex-col items-center gap-1 py-2.5 text-xs ${on ? "text-rose" : "text-ash"}`}><n.icon size={21} strokeWidth={1.7} />{n.label}</Link>
            ); })}
          </nav>
        )}
        {!theater && <ComeIn base={base} />}
        <ConnectionPill />
        <CallVideo />
        <AnimatePresence>
          {chat && !theater && (
            <motion.div className="fixed inset-0 z-40 bg-ink/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setChat(false)}>
              <motion.aside onClick={(e) => e.stopPropagation()} aria-label="Chat" className="glass absolute inset-x-0 bottom-0 h-[82dvh] rounded-t-3xl md:inset-y-0 md:left-auto md:right-0 md:h-full md:w-[24rem] md:rounded-none md:rounded-l-3xl" initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 0.8, 0.24, 1] }}>
                <Chat onClose={() => setChat(false)} />
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>
        <BudgetWarning />
        <div aria-live="polite" className="pointer-events-none fixed inset-x-4 top-[calc(4.5rem+env(safe-area-inset-top))] z-[60] flex flex-col items-center gap-2">
          <AnimatePresence>{room.toasts.map((t) => (
            <motion.p key={t.id} layout initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={`max-w-md rounded-2xl px-5 py-3 text-sm shadow-2xl ${t.tone === "bad" ? "bg-burgundy text-cream" : "bg-plum text-cream"}`}>{t.text}</motion.p>
          ))}</AnimatePresence>
        </div>
      </MotionConfig>
    </FeatureContext.Provider>
  );
}

export const Badge = ({ n }: { n: number }) => <span className="absolute right-1 top-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-rose px-1 text-[0.7rem] font-bold text-ink">{n > 9 ? "9+" : n}</span>;

/** When the other person is already in the theatre, joining is one tap from anywhere. */
function ComeIn({ base }: { base: string }) {
  const { partner, partnerPresence, playback, sources } = useRoom();
  const film = sources.find((s) => s.id === playback.source_id);
  const show = Boolean(partner && film && partnerPresence && partnerPresence.status !== "lobby");
  return (
    <AnimatePresence>
      {show && (
        <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} className="glass fixed inset-x-3 bottom-[calc(5.6rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-xl items-center gap-4 rounded-3xl p-3 pl-5 shadow-2xl md:bottom-6">
          <p className="min-w-0 flex-1 leading-snug"><span className="block truncate font-title text-lg">{film!.title}</span><span className="text-sm text-ash">{partner!.display_name} is in the theatre</span></p>
          <Link href={`${base}/watch`} className={btn("primary")}>Join</Link>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ConnectionPill() {
  const { connection } = useRoom();
  const [slow, setSlow] = useState(false);
  // Do not flash on the very first connection.
  useEffect(() => { const t = setTimeout(() => setSlow(connection !== "live"), connection === "live" ? 0 : connection === "connecting" ? 4000 : 400); return () => clearTimeout(t); }, [connection]);
  if (!slow || connection === "live") return null;
  return <p role="status" className="glass fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-[55] flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-sm"><WifiOff size={15} className="breathe text-rose" />Reconnecting to your room</p>;
}

export function CallButton() {
  const { voice, partner, partnerPresence } = useRoom();
  const [open, setOpen] = useState(false);
  const [volume, setVolume] = useState(1);
  const calling = partnerPresence?.voice && !voice.on;
  if (!partner) return null;
  if (!voice.on) return (
    <IconButton label={calling ? `${partner.display_name} is on the line. Join the call` : "Start a voice call"} onClick={voice.start} disabled={voice.connecting} className={calling ? "bg-rose text-ink hover:bg-blush hover:text-ink" : ""}>
      <Phone size={19} className={calling || voice.connecting ? "breathe" : ""} />
    </IconButton>
  );
  return (
    <div className="relative">
      <IconButton label="Call controls" aria-expanded={open} onClick={() => setOpen(!open)} className={voice.connected ? "bg-emerald-400/20 text-emerald-300" : "bg-blush/10"}>{voice.muted ? <MicOff size={19} /> : <Mic size={19} />}</IconButton>
      {open && (
        <div className="absolute right-0 top-13 z-50 w-72 rounded-3xl border border-blush/10 bg-plum p-4 shadow-2xl">
          <p className="mb-3 text-sm text-ash">{voice.connected ? `Talking with ${partner.display_name}` : partnerPresence?.voice ? "Connecting…" : `Waiting for ${partner.display_name} to pick up`}</p>
          <div className="flex gap-2">
            <Button tone="quiet" className="flex-1 px-3" onClick={() => voice.setMuted(!voice.muted)}>{voice.muted ? "Unmute" : "Mute"}</Button>
            <IconButton label={voice.camera ? "Turn camera off" : "Turn camera on (uses more data)"} onClick={() => voice.setCamera(!voice.camera)} className="bg-blush/10">{voice.camera ? <Video size={18} /> : <VideoOff size={18} />}</IconButton>
            <IconButton label="Hang up" onClick={() => { voice.stop(); setOpen(false); }} className="bg-burgundy text-cream hover:bg-burgundy/80"><PhoneOff size={18} /></IconButton>
          </div>
          <label className="mt-3 block text-sm text-ash">{partner.display_name}&apos;s volume
            <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => { setVolume(+e.target.value); voice.setVolume(+e.target.value); }} className="bar" style={{ "--fill": `${volume * 100}%` } as React.CSSProperties} />
          </label>
          <p className="text-xs text-smoke">Voice uses about 20 MB an hour. The camera adds about 100 MB.</p>
        </div>
      )}
    </div>
  );
}

function CallVideo() {
  const { voice } = useRoom();
  if (!voice.remoteVideo && !voice.localVideo) return null;
  return (
    <div className="fixed bottom-28 right-3 z-40 flex w-36 flex-col gap-2 sm:w-44">
      {voice.remoteVideo && <Stream s={voice.remoteVideo} label="Their camera" />}
      {voice.localVideo && <Stream s={voice.localVideo} label="Your camera" mirror />}
    </div>
  );
}
function Stream({ s, label, mirror }: { s: MediaStream; label: string; mirror?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = s; }, [s]);
  return <video ref={ref} autoPlay muted playsInline aria-label={label} className={`aspect-[4/3] w-full rounded-2xl border border-blush/15 object-cover ${mirror ? "-scale-x-100" : ""}`} />;
}

function BudgetWarning() {
  const d = useData();
  const w = activeWarning(d);
  const base = useBase();
  const over = w !== null && totalUsed(d) >= d.budgetMB * 1e6;
  return (
    <Dialog open={w !== null} onClose={() => setData({ dismissed: w ?? 0 })} title={over ? "That is all of your data budget" : `${w}% of your data budget is gone`}>
      <p className="text-ash">You have used {bytes(totalUsed(d))} of {bytes(d.budgetMB * 1e6)} on this device.{!d.lowData && " Low-data mode keeps video at 360p or below."}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        {!d.lowData && <Button onClick={() => setData({ lowData: true, dismissed: w ?? 0 })}>Turn on low-data mode</Button>}
        <Button tone={d.lowData ? "primary" : "quiet"} onClick={() => setData({ dismissed: w ?? 0 })}>Keep watching</Button>
        <Link href={`${base}/us#data`} onClick={() => setData({ dismissed: w ?? 0 })} className={btn("ghost")}>Change budget</Link>
      </div>
    </Dialog>
  );
}

