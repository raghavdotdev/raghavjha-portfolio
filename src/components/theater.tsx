"use client";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Captions, Gauge, Loader2, Maximize, MessageCircle, Minimize, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, SlidersHorizontal, SmilePlus, Volume2, VolumeX } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { totalUsed, setData, useData } from "@/lib/data-usage";
import { bytes, clock } from "@/lib/format";
import { pickUnder, estimateBytes } from "@/lib/quality";
import { expectedPosition } from "@/lib/sync";
import { supabase } from "@/lib/supabase/client";
import { useWatch } from "@/lib/use-watch";
import type { Quality } from "@/lib/player";
import { Chat, EMOJI } from "./chat";
import { FilmCard } from "./cards";
import { useRoom } from "./room-provider";
import { Badge, CallButton, useBase } from "./shell";
import { SubtitleUpload } from "./subtitle-upload";
import { Avatar, Button, IconButton, presenceText, presenceTone, Switch } from "./ui";
import { btn } from "./ui-classes";

type Sub = { key: string; label: string; lang: string; url: string };
const store = (k: string, fallback: string) => { try { return localStorage.getItem(`afterhours:${k}`) ?? fallback; } catch { return fallback; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(`afterhours:${k}`, v); } catch { /* private mode */ } };

export function Theater() {
  const room = useRoom();
  const { playback, sources, partner, partnerPresence, command, serverNow } = room;
  const base = useBase();
  const film = sources.find((s) => s.id === playback.source_id) ?? null;
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const w = useWatch(video, film);
  const data = useData();
  const [startUsage] = useState(() => totalUsed(data));
  const [panel, setPanel] = useState<null | "settings" | "react">(null);
  const [chat, setChat] = useState(false);
  const [seenMessages, setSeen] = useState(room.messages.length);
  const [awake, setAwake] = useState(true);
  const [full, setFull] = useState(false);
  const [time, setTime] = useState({ now: playback.position, duration: film?.duration_s ?? 0, loaded: 0 });
  const [scrub, setScrub] = useState<number | null>(null);
  const [volume, setVolume] = useState(() => (typeof window === "undefined" ? 1 : Number(store("volume", "1"))));
  const [muted, setMuted] = useState(false);
  const [duck, setDuck] = useState(() => (typeof window === "undefined" ? true : store("duck", "1") === "1"));

  const partnerInside = Boolean(partnerPresence && partnerPresence.status !== "lobby");
  const wanted = playback.playing;
  const ended = !w.snap.growing && !wanted && time.duration > 0 && playback.position >= time.duration - 1.5;

  // ── "Play" on a film page means play: start as soon as both screens can ──
  const [auto, setAuto] = useState(() => typeof location !== "undefined" && new URLSearchParams(location.search).has("play"));
  const iAmReady = !w.stalled && !w.error;
  const partnerReady = partnerPresence?.status === "ready" || partnerPresence?.status === "watching";
  const start = useCallback(() => {
    setAuto(false);
    history.replaceState(null, "", location.pathname);
    void command("play");
  }, [command]);
  useEffect(() => {
    if (!auto || !film) return;
    if (wanted) { const t = setTimeout(() => setAuto(false), 0); return () => clearTimeout(t); }
    if (iAmReady && (!partnerPresence || partnerReady)) { const t = setTimeout(start, 300); return () => clearTimeout(t); }
  }, [auto, film, wanted, iAmReady, partnerPresence, partnerReady, start]);

  // ── subtitles ─────────────────────────────────────────────────────────
  const [extra, setExtra] = useState<Sub[]>([]);
  const [sub, setSub] = useState("off");
  const roomId = room.room.id, filmId = film?.id;
  useEffect(() => {
    if (!filmId) return;
    let urls: string[] = [], stop = false;
    void supabase().from("subtitle_tracks").select("id,label,lang,vtt").eq("source_id", filmId).eq("room_id", roomId).then(({ data: rows }) => {
      if (stop || !rows) return;
      const next = rows.map((r) => ({ key: r.id as string, label: r.label as string, lang: r.lang as string, url: URL.createObjectURL(new Blob([r.vtt as string], { type: "text/vtt" })) }));
      urls = next.map((n) => n.url);
      setExtra(next);
    });
    return () => { stop = true; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [filmId, roomId, room.subtitleRev]);
  const subs: Sub[] = useMemo(() => [...(w.playable?.id === filmId ? w.playable?.subtitles ?? [] : []).map((s, i) => ({ ...s, key: `src-${i}` })), ...extra], [w.playable, filmId, extra]);
  const chosenSub = subs.find((s) => s.key === sub);

  // ── clock for the interface ───────────────────────────────────────────
  useEffect(() => {
    if (!video) return;
    const t = setInterval(() => {
      let loaded = 0;
      for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= video.currentTime + 0.5) loaded = Math.max(loaded, video.buffered.end(i));
      const duration = w.snap.growing ? (w.snap.publishedEnd ?? (video.seekable.length ? video.seekable.end(video.seekable.length - 1) : 0)) : Number.isFinite(video.duration) ? video.duration : w.snap.publishedEnd ?? film?.duration_s ?? 0;
      setTime({ now: video.readyState > 0 ? video.currentTime : expectedPosition(playback, serverNow()), duration, loaded });
    }, 500);
    return () => clearInterval(t);
  }, [video, film, playback, serverNow, w.snap.growing, w.snap.publishedEnd]);

  // ── volume, and stepping back when someone speaks ─────────────────────
  const target = muted ? 0 : volume * (duck && room.speaking ? 0.3 : 1);
  useEffect(() => {
    if (!video) return;
    const from = video.volume, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 250); video.volume = Math.min(1, Math.max(0, from + (target - from) * k)); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [video, target]);

  // ── controls come and go ──────────────────────────────────────────────
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => { setAwake(true); clearTimeout(idle.current); idle.current = setTimeout(() => setAwake(false), 3200); }, []);
  useEffect(() => { idle.current = setTimeout(() => setAwake(false), 5000); return () => clearTimeout(idle.current); }, []);
  const showControls = awake || !wanted || playback.held || panel !== null || w.needsTap || Boolean(partnerPresence?.voice && !room.voice.on);

  const toggle = useCallback(() => {
    if (!video) return;
    if (wanted) void command("pause", { position: expectedPosition(playback, serverNow()) });
    else { setAuto(false); void command("play", ended ? { position: 0 } : {}); }
  }, [video, wanted, command, playback, serverNow, ended]);
  const jump = useCallback((d: number) => {
    const to = Math.min(Math.max(0, expectedPosition(playback, serverNow()) + d), Math.max(0, time.duration - 1));
    void command("seek", { position: to });
  }, [command, playback, serverNow, time.duration]);

  type SafariVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitSetPresentationMode?: (m: string) => void; webkitPresentationMode?: string };
  const fullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (stage.current?.requestFullscreen) void stage.current.requestFullscreen().catch(() => {});
    else (video as SafariVideo | null)?.webkitEnterFullscreen?.();   // iPhone
  }, [video]);
  const pip = useCallback(async () => {
    const v = video as SafariVideo | null;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (v.requestPictureInPicture) await v.requestPictureInPicture();
      else v.webkitSetPresentationMode?.(v.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture");
    } catch { room.toast("Picture-in-picture is not available right now.", "bad"); }
  }, [video, room]);
  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input:not([type=range]),textarea,select,[role=dialog]") || e.metaKey || e.ctrlKey || e.altKey) return;
      const on = (e.target as HTMLElement).closest("button,a,input");
      if (e.key === " " && !on || e.key === "k") { e.preventDefault(); toggle(); }
      else if (e.key === "ArrowLeft" && !on) jump(-10);
      else if (e.key === "ArrowRight" && !on) jump(10);
      else if (e.key === "f") fullscreen();
      else if (e.key === "m") setMuted((m) => !m);
      else if (e.key === "Escape") setPanel(null);
      else return;
      wake();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [toggle, jump, fullscreen, wake]);

  // Unread count while chat is hidden on this page.
  const newOnes = room.messages.length - seenMessages;
  const openChat = (o: boolean) => { setChat(o); setSeen(room.messages.length); };
  const visibleUnread = chat ? 0 : Math.max(0, newOnes);

  if (!film) return (
    <div className="mx-auto max-w-7xl px-4 pb-20 pt-10 sm:px-8">
      <Link href={base} className={btn("ghost", "-ml-4")}><ArrowLeft size={18} />Back</Link>
      <h1 className="mt-6 text-5xl">Nothing is on yet.</h1><p className="mb-8 mt-3 text-lg text-ash">Pick something and press play.</p>
      <div className="flex flex-wrap gap-5">{sources.filter((s) => s.status === "ready").map((s) => <FilmCard key={s.id} s={s} />)}</div>
    </div>
  );

  const used = totalUsed(data);
  const at = scrub ?? time.now;
  const cap: Quality = w.snap.quality;
  const kbps = w.snap.levels.find((l) => l.height === w.snap.activeHeight)?.kbps ?? pickUnder(film.renditions, cap === "auto" ? (data.lowData ? 360 : 1080) : cap)?.kbps;
  const remaining = kbps && time.duration ? estimateBytes(kbps, Math.max(0, time.duration - time.now)) : null;
  const preroll = !wanted && !ended && !w.error && !w.waitingForFile && playback.position < 2 && !w.needsTap;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-black lg:flex-row">
      <div ref={stage} onPointerMove={wake} onPointerDown={wake} className={`relative flex-1 overflow-hidden bg-black ${showControls ? "" : "cursor-none"} ${chat ? "max-lg:portrait:flex-none max-lg:portrait:aspect-video" : ""}`}>
        <video ref={setVideo} playsInline preload="auto" className="absolute inset-0 size-full" onClick={() => { if (matchMedia("(pointer: fine)").matches) toggle(); }} onDoubleClick={fullscreen}>
          {chosenSub && <track key={chosenSub.key} kind="subtitles" label={chosenSub.label} srcLang={chosenSub.lang} src={chosenSub.url} default ref={(t) => { if (t) t.track.mode = "showing"; }} />}
        </video>

        <Reactions />

        {/* top */}
        <motion.div animate={{ opacity: showControls ? 1 : 0 }} transition={{ duration: 0.3 }} className={`absolute inset-x-0 top-0 z-20 flex items-start gap-2 bg-gradient-to-b from-black/90 via-black/50 to-transparent p-3 pb-14 pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-5 sm:pb-20 ${showControls ? "" : "pointer-events-none"}`}>
          <Link href={base} aria-label="Leave the theatre" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/10"><ArrowLeft size={21} /></Link>
          <div className="min-w-0 flex-1 pt-1.5"><h1 className="truncate text-xl leading-tight">{film.title}</h1>
            <p className="flex items-center gap-2 text-sm text-cream/90" data-testid="partner-status">{partner ? <><Avatar id={partner.avatar} size={18} lit={partnerInside} /><i className={`size-1.5 rounded-full ${presenceTone(partnerPresence)}`} />{partner.display_name}: {presenceText(partnerPresence)}</> : "Watching alone"}</p></div>
          <CallButton />
          <button onClick={() => setPanel(panel === "settings" ? null : "settings")} className="flex min-h-11 items-center gap-1.5 rounded-full bg-black/40 px-3.5 text-sm tabular-nums hover:bg-white/10" aria-label={`Data used this session: ${bytes(used - startUsage)}`} data-testid="data-used"><Gauge size={16} className="text-rose" />{bytes(used - startUsage)}</button>
        </motion.div>

        {/* middle */}
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-5 [&>*]:pointer-events-auto">
          {w.error ? <Panel><h2 className="text-2xl">This is not playing</h2><p className="mt-2 text-ash">{w.error}</p><div className="mt-5 flex justify-center gap-3"><Button onClick={w.retry}>Try again</Button><Link href={base} className={btn("quiet")}>Pick another</Link></div>{film?.provider === "reviewed_torrent" && <p className="mt-3 text-sm text-ash">Progressive playback depends on peers and format support. <Link href={`${base}/add`} className="underline text-blush">Use the import and conversion option</Link> for a more reliable source.</p>}</Panel>
          : w.waitingForFile ? <FilePicker film={film} onFile={w.setFile} />
          : w.needsTap ? <button onClick={w.tapIn} className="grid place-items-center gap-4" data-testid="tap-in"><span className="grid size-24 place-items-center rounded-full bg-rose text-ink shadow-[0_0_80px_rgb(232_137_154/0.55)]"><Play size={38} fill="currentColor" className="ml-1.5" /></span><span className="text-lg">{partner && wanted ? `${partner.display_name} pressed play. Tap to join.` : "Tap to start with sound"}</span></button>
          : playback.held && !w.stalled ? <Panel><Loader2 className="mx-auto mb-3 animate-spin text-rose" /><h2 className="text-xl" data-testid="waiting">Waiting for {partner?.display_name ?? "their screen"}</h2><p className="mt-1 text-ash">{partnerPresence?.status === "tap" ? "They need to tap play once." : partnerPresence?.status === "file" ? "They are choosing their file." : "Their connection is catching up."}</p><Button tone="quiet" className="mt-4" onClick={room.stopWaiting}>Keep watching without them</Button></Panel>
          : wanted && w.stalled ? <div className="grid justify-items-center gap-3 text-center" role="status" data-testid="buffering"><Loader2 size={40} className="animate-spin text-rose" /><p className="rounded-full bg-black/60 px-4 py-1.5">{w.snap.reconnecting ? "Connection lost. Trying again" : playback.held ? "Loading. The film is waiting for you" : "Loading"}</p></div>
          : preroll ? <Panel>
              <h2 className="text-3xl leading-tight">{film.title}</h2>
              <p className="mt-2 text-ash">{remaining ? <>About <strong className="text-cream">{bytes(remaining)}</strong> at {w.snap.activeHeight ?? pickUnder(film.renditions, data.lowData ? 360 : 1080)?.height}p on this device</> : film.provider === "local" ? "No data used. You each have a copy." : "Data use will show once it starts"}</p>
              {partner && <p className="mt-3 flex items-center justify-center gap-2"><i className={`size-2 rounded-full ${presenceTone(partnerPresence)}`} />{partner.display_name}: {partnerPresence?.status === "lobby" ? "Online, not in the theatre yet" : presenceText(partnerPresence)}</p>}
              <Button className="mt-5 min-h-13 w-full text-lg" onClick={start} busy={w.stalled && !auto} data-testid="preroll-play">{!w.stalled && <Play size={19} fill="currentColor" />}{auto && partnerPresence && !partnerReady ? "Start without waiting" : w.stalled ? "Getting ready" : "Play"}</Button>
              {auto && partnerPresence && !partnerReady && <p className="mt-3 text-sm text-ash" role="status">Starts by itself when {partner?.display_name} is ready.</p>}
            </Panel>
          : ended ? <Panel><h2 className="text-3xl">The end.</h2><p className="mt-2 text-ash">{partnerInside ? "Stay on the line a while." : "Saved to your history."}</p><div className="mt-5 flex justify-center gap-3"><Link href={base} className={btn("primary")}>What next?</Link><Button tone="quiet" onClick={toggle}>Watch again</Button></div></Panel>
          : null}
        </div>

        {/* bottom */}
        <motion.div animate={{ opacity: showControls ? 1 : 0, y: showControls ? 0 : 12 }} transition={{ duration: 0.3 }} className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-16 sm:px-5 ${showControls ? "" : "pointer-events-none"}`}>
          {w.snap.growing && <p className="mb-1 text-xs text-ash">Converting live · seeking is available through published video only.</p>}
          <input type="range" min={0} max={Math.max(0, time.duration - (w.snap.growing ? 0.2 : 0)) || 1} step={0.1} value={at} aria-label="Position" aria-valuetext={`${clock(at)} of ${clock(time.duration)}`} disabled={!time.duration} className="bar"
            style={{ "--fill": `${(at / (time.duration || 1)) * 100}%`, "--load": `${(time.loaded / (time.duration || 1)) * 100}%` } as React.CSSProperties}
            onChange={(e) => { setScrub(+e.target.value); wake(); }}
            onPointerUp={(e) => { const p = +e.currentTarget.value; void command("seek", { position: p }).then(() => setScrub(null)); }}
            onKeyUp={(e) => { if (scrub !== null && /Arrow|Home|End|Page/.test(e.key)) void command("seek", { position: scrub }).then(() => setScrub(null)); }} />
          <div className="flex items-center gap-0.5 sm:gap-1.5">
            <IconButton label={wanted ? "Pause for both" : "Play for both"} onClick={toggle} data-testid="toggle">{wanted ? <Pause size={25} fill="currentColor" /> : <Play size={25} fill="currentColor" />}</IconButton>
            <IconButton label="Back 10 seconds" onClick={() => jump(-10)}><RotateCcw size={20} /></IconButton>
            <IconButton label="Forward 10 seconds" onClick={() => jump(10)} className="max-sm:hidden"><RotateCw size={20} /></IconButton>
            <span className="mr-auto whitespace-nowrap px-1 text-sm tabular-nums text-cream/90">{clock(at)}<span className="text-ash max-sm:hidden"> / {clock(time.duration)}</span></span>
            <IconButton label={muted ? "Unmute" : "Mute"} onClick={() => setMuted(!muted)}>{muted || volume === 0 ? <VolumeX size={21} /> : <Volume2 size={21} />}</IconButton>
            <input type="range" min={0} max={1} step={0.02} value={muted ? 0 : volume} aria-label="Film volume" onChange={(e) => { setMuted(false); setVolume(+e.target.value); keep("volume", e.target.value); }} className="bar hidden max-w-24 lg:block" style={{ "--fill": `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties} />
            <IconButton label="React" aria-expanded={panel === "react"} onClick={() => setPanel(panel === "react" ? null : "react")}><SmilePlus size={21} /></IconButton>
            <IconButton label="Quality, sound and subtitles" aria-expanded={panel === "settings"} onClick={() => setPanel(panel === "settings" ? null : "settings")}><SlidersHorizontal size={20} /></IconButton>
            <IconButton label="Picture in picture" onClick={pip} className="max-sm:hidden"><PictureInPicture2 size={20} /></IconButton>
            <IconButton label={chat ? "Hide chat" : "Chat"} aria-expanded={chat} onClick={() => openChat(!chat)}><MessageCircle size={21} />{visibleUnread > 0 && <Badge n={visibleUnread} />}</IconButton>
            <IconButton label={full ? "Leave full screen" : "Full screen"} onClick={fullscreen}>{full ? <Minimize size={21} /> : <Maximize size={21} />}</IconButton>
          </div>
        </motion.div>

        <AnimatePresence>
          {panel === "react" && (
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }} className="glass absolute bottom-24 left-1/2 z-30 flex w-max max-w-[94%] -translate-x-1/2 flex-wrap justify-center rounded-[2rem] p-1.5">
              {EMOJI.map((e) => <button key={e} aria-label={`React ${e}`} onClick={() => room.react(e)} className="grid size-12 place-items-center rounded-full text-2xl transition-transform hover:bg-white/10 active:scale-125">{e}</button>)}
            </motion.div>
          )}
          {panel === "settings" && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }} role="group" aria-label="Playback settings" className="absolute inset-x-3 bottom-24 z-30 max-h-[calc(100%-7rem)] overflow-y-auto rounded-3xl border border-blush/10 bg-plum p-5 shadow-2xl sm:left-auto sm:right-5 sm:w-88">
              <p className="flex items-baseline justify-between"><span className="text-ash">Used this session</span><strong className="text-lg tabular-nums">{bytes(used - startUsage)}</strong></p>
              {remaining !== null && film.provider !== "local" && <p className="flex items-baseline justify-between text-sm"><span className="text-ash">Rest of the film</span><span className="tabular-nums">about {bytes(remaining)}</span></p>}
              <p className="flex items-baseline justify-between text-sm"><span className="text-ash">Budget left</span><span className="tabular-nums">{bytes(Math.max(0, data.budgetMB * 1e6 - used))}</span></p>
              {film.provider !== "local" && <>
                <Switch checked={data.lowData} onChange={(lowData) => setData({ lowData })} label="Low-data mode" hint="Auto quality stays at 360p or below" />
                {w.snap.levels.length > 0 && <Choices label={`Quality${w.snap.activeHeight ? ` (now ${w.snap.activeHeight}p)` : ""}`} value={String(w.snap.quality)} onPick={(v) => w.setQuality(v === "auto" ? "auto" : +v)} options={[["auto", "Auto"], ...w.snap.levels.map((l) => [String(l.height), `${l.height}p`] as [string, string])]} />}
              </>}
              {w.snap.audioTracks.length > 1 && <Choices label="Sound" value={String(w.snap.audioTrack)} onPick={(v) => w.setAudio(+v)} options={w.snap.audioTracks.map((t) => [String(t.id), t.label])} />}
              <Choices label="Subtitles" value={chosenSub ? sub : "off"} onPick={setSub} options={[["off", "Off"], ...subs.map((s) => [s.key, s.label] as [string, string])]} icon={<Captions size={15} />} />
              <div className="-ml-4"><SubtitleUpload source={film} /></div>
              <div className="border-t border-blush/10 pt-1">
                <Switch checked={duck} onChange={(v) => { setDuck(v); keep("duck", v ? "1" : "0"); }} label="Lower the film when we talk" />
                <PauseSwitch />
              </div>
              <p className="pt-2 text-xs text-smoke">{wanted && !w.stalled ? `This screen is ${Math.abs(w.drift) < 0.1 ? "in sync" : `${Math.abs(w.drift).toFixed(2)} s ${w.drift > 0 ? "ahead" : "behind"}`}.` : "Paused."}</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {chat && <aside className={`min-h-0 bg-soot lg:w-96 lg:flex-none lg:border-l lg:border-blush/10 max-lg:portrait:flex-1 max-lg:landscape:absolute max-lg:landscape:inset-y-0 max-lg:landscape:right-0 max-lg:landscape:z-40 max-lg:landscape:w-80`}><Chat onClose={() => openChat(false)} /></aside>}
    </div>
  );
}

const Panel = ({ children }: { children: React.ReactNode }) => <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.35 }} className="glass w-full max-w-sm rounded-3xl p-6 text-center sm:p-7">{children}</motion.div>;

function Choices({ label, value, options, onPick, icon }: { label: string; value: string; options: [string, string][]; onPick: (v: string) => void; icon?: React.ReactNode }) {
  return <fieldset className="py-3"><legend className="mb-2 flex items-center gap-1.5 text-sm text-ash">{icon}{label}</legend><div className="flex flex-wrap gap-1.5">{options.map(([v, l]) => <button key={v} aria-pressed={v === value} onClick={() => onPick(v)} className={`min-h-10 rounded-full px-3.5 text-sm ${v === value ? "bg-rose font-semibold text-ink" : "bg-blush/10 hover:bg-blush/20"}`}>{l}</button>)}</div></fieldset>;
}

export function PauseSwitch() {
  const { room, toast } = useRoom();
  return <Switch checked={room.pause_on_buffer} label="Pause for both when one buffers" hint="Applies to both of you"
    onChange={async (v) => { const { error } = await supabase().from("rooms").update({ pause_on_buffer: v }).eq("id", room.id); if (error) toast("That setting did not save.", "bad"); }} />;
}

function Reactions() {
  const { reactions, meId } = useRoom();
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      <AnimatePresence>{reactions.map((r) => {
        const x = (parseInt(r.id.slice(0, 4), 16) / 65535) * 18;
        return <motion.span key={r.id} data-testid="reaction" className="absolute bottom-28 text-5xl" style={r.from === meId ? { right: `${4 + x}%` } : { left: `${4 + x}%` }} initial={{ y: 40, opacity: 0, scale: 0.5 }} animate={{ y: -260, opacity: [0, 1, 1, 0], scale: 1, rotate: x - 9 }} exit={{ opacity: 0 }} transition={{ duration: 3.4, ease: "easeOut" }}>{r.emoji}</motion.span>;
      })}</AnimatePresence>
    </div>
  );
}

function FilePicker({ film, onFile }: { film: { title: string; duration_s: number | null }; onFile: (f: File) => void }) {
  const [warn, setWarn] = useState<File | null>(null);
  function check(f: File) {
    const v = document.createElement("video");
    const url = URL.createObjectURL(f);
    const done = (ok: boolean) => { URL.revokeObjectURL(url); if (ok) onFile(f); else setWarn(f); };
    v.preload = "metadata";
    v.onloadedmetadata = () => done(!film.duration_s || Math.abs(v.duration - film.duration_s) < 3);
    v.onerror = () => done(true);   // let the player explain what is wrong
    v.src = url;
  }
  return (
    <Panel>
      <h2 className="text-2xl">Open your copy</h2>
      <p className="mt-2 text-ash">{warn ? "This file is a different length from the one you planned, so scenes may not line up." : `Choose your file of ${film.title}. It stays on this device and uses no data.`}</p>
      <label className={btn("primary", "mt-5 w-full cursor-pointer")}>Choose file<input type="file" accept="video/*,.mkv" className="sr-only" onChange={(e) => e.target.files?.[0] && check(e.target.files[0])} /></label>
      {warn && <Button tone="quiet" className="mt-3 w-full" onClick={() => onFile(warn)}>Use it anyway</Button>}
    </Panel>
  );
}

