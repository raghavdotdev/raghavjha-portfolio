"use client";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { clockOffset, newer, type ClockSample } from "@/lib/sync";
import { meterPage } from "@/lib/data-usage";
import { Voice, VOICE_OFF, type Signal, type VoiceSnapshot } from "@/lib/voice";
import type { HistoryItem, Message, MovieNight, PlaybackState, Presence, Profile, Room, Source, WatchlistItem } from "@/lib/types";

export type RoomData = {
  room: Room; members: Profile[]; sources: Source[]; watchlist: WatchlistItem[];
  history: HistoryItem[]; nights: MovieNight[]; messages: Message[]; playback: PlaybackState;
};
type Table = "room" | "members" | "sources" | "watchlist" | "history" | "nights";
export type Reaction = { id: string; emoji: string; from: string };
type Toast = { id: number; text: string; tone: "info" | "bad" };
export type Connection = "connecting" | "live" | "reconnecting";

type Ctx = RoomData & {
  meId: string; guest: boolean; email: string | null; me: Profile; partner: Profile | null;
  connection: Connection; partnerPresence: Presence | null; presence: Presence; setPresence: (p: Partial<Presence>) => void;
  serverNow: () => number;
  command: (action: "play" | "pause" | "seek" | "load", o?: { position?: number; source?: string }) => Promise<boolean>;
  report: (buffering: boolean, position: number) => void; stopWaiting: () => void;
  refresh: (t: Table) => Promise<void>;
  sendMessage: (body: string) => Promise<boolean>; loadOlder: () => Promise<boolean>;
  unread: number; setChatOpen: (open: boolean) => void;
  react: (emoji: string) => void; reactions: Reaction[];
  toast: (text: string, tone?: Toast["tone"]) => void; toasts: Toast[];
  voice: VoiceSnapshot & { start: () => void; stop: () => void; setMuted: (m: boolean) => void; setCamera: (c: boolean) => void; setVolume: (v: number) => void };
  speaking: boolean; subtitleRev: number;
};
const RoomContext = createContext<Ctx | null>(null);
export const useRoom = () => {
  const c = useContext(RoomContext);
  if (!c) throw new Error("useRoom needs a RoomProvider");
  return c;
};

const RANK: Presence["status"][] = ["lobby", "loading", "file", "tap", "buffering", "ready", "watching"];
let toastId = 0;

export function RoomProvider({ initial, meId, guest, email, children }: {
  initial: RoomData; meId: string; guest: boolean; email: string | null; children: React.ReactNode;
}) {
  const roomId = initial.room.id;
  const db = supabase();
  const [data, setDataState] = useState(initial);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [presences, setPresences] = useState<Record<string, Presence>>({});
  const [presence, setPresenceState] = useState<Presence>({ status: "lobby", voice: false, muted: false });
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [unread, setUnread] = useState(0);
  const [voiceState, setVoiceState] = useState(VOICE_OFF);
  const [speaking, setSpeaking] = useState(false);
  const [subtitleRev, setSubtitleRev] = useState(0);

  const channel = useRef<RealtimeChannel | null>(null);
  const live = useRef(false);
  const offset = useRef(0);
  const playback = useRef(initial.playback);
  const presenceRef = useRef(presence);
  const chatOpen = useRef(false);
  const voiceRef = useRef<Voice | null>(null);
  const buffering = useRef<{ source: string; value: boolean; position: number } | null>(null);
  const reportQueue = useRef(Promise.resolve());

  const me = data.members.find((m) => m.id === meId)!;
  const partner = data.members.find((m) => m.id !== meId) ?? null;
  const partnerId = partner?.id;
  const partnerPresence = (partnerId && presences[partnerId]) || null;

  const toast = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = ++toastId;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const applyPlayback = useCallback((s: PlaybackState | null) => {
    if (!s) return;
    playback.current = newer(playback.current, s);
    setDataState((d) => (d.playback === playback.current ? d : { ...d, playback: playback.current }));
  }, []);

  const addMessages = useCallback((incoming: Message[]) => setDataState((d) => {
    const seen = new Set(d.messages.map((m) => m.id));
    const fresh = incoming.filter((m) => !seen.has(m.id));
    return fresh.length ? { ...d, messages: [...d.messages, ...fresh].sort((a, b) => a.created_at.localeCompare(b.created_at)) } : d;
  }), []);

  const refresh = useCallback(async (t: Table) => {
    const q = {
      room: () => db.from("rooms").select("*").eq("id", roomId).single(),
      members: () => db.from("room_members").select("profiles(*)").eq("room_id", roomId),
      sources: () => db.from("media_sources").select("*").or(`room_id.is.null,room_id.eq.${roomId}`).order("created_at"),
      watchlist: () => db.from("watchlist").select("*").eq("room_id", roomId).order("created_at", { ascending: false }),
      history: () => db.from("watch_history").select("*").eq("room_id", roomId).order("last_watched_at", { ascending: false }).limit(50),
      nights: () => db.from("movie_nights").select("*").eq("room_id", roomId).order("starts_at"),
    }[t];
    const r = await q();
    if (r.error || !r.data) return;
    const value = t === "members" ? (r.data as unknown as { profiles: Profile }[]).map((x) => x.profiles) : r.data;
    // Losing your own seat (for example, reopening the link in another browser) means you are out.
    // A full reload on purpose: it drops every subscription this seat had.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (t === "members" && !(value as Profile[]).some((m) => m.id === meId)) { location.assign("/"); return; }
    setDataState((d) => ({ ...d, [t]: value }));
  }, [db, roomId, meId]);

  const fetchPlayback = useCallback(async () => {
    const { data: s } = await db.from("playback_state").select("*").eq("room_id", roomId).single();
    applyPlayback(s as PlaybackState | null);
  }, [db, roomId, applyPlayback]);

  const calibrate = useCallback(async () => {
    const samples: ClockSample[] = [];
    for (let i = 0; i < 4; i++) {
      const sent = Date.now();
      const { data: server } = await db.rpc("server_now");
      if (typeof server === "number") samples.push({ sent, server, received: Date.now() });
    }
    if (samples.length) offset.current = clockOffset(samples);
  }, [db]);

  const sendReport = useCallback(() => {
    const b = buffering.current;
    if (!b) return;
    // One at a time and in order: "buffering" must never overtake "ready".
    reportQueue.current = reportQueue.current.then(async () => {
      const { data: s, error } = await db.rpc("report_buffering", { p_room: roomId, p_source: b.source, p_buffering: b.value, p_position: b.position });
      if (!error) applyPlayback(s as PlaybackState);
    }).catch(() => {});
  }, [db, roomId, applyPlayback]);

  // ── the live connection ───────────────────────────────────────────────
  useEffect(() => {
    let disposed = false, attempts = 0, generation = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      clearTimeout(retry);
      const mine = ++generation;
      if (channel.current) { const old = channel.current; channel.current = null; await db.removeChannel(old).catch(() => {}); }
      await db.realtime.setAuth().catch(() => {});
      if (disposed || mine !== generation) return;
      const ch = db.channel(`room:${roomId}`, { config: { private: true, broadcast: { self: false }, presence: { key: meId } } });
      channel.current = ch;
      const current = () => !disposed && channel.current === ch;

      ch.on("broadcast", { event: "playback" }, ({ payload }) => current() && applyPlayback(payload as PlaybackState));
      ch.on("broadcast", { event: "message" }, ({ payload }) => {
        const m = payload as Message;
        addMessages([m]);
        if (m.user_id !== meId && !chatOpen.current) setUnread((n) => n + 1);
      });
      ch.on("broadcast", { event: "changed" }, ({ payload }) => {
        const map: Record<string, Table> = { watchlist: "watchlist", movie_nights: "nights", media_sources: "sources", room_members: "members", rooms: "room" };
        if ((payload as { table: string }).table === "subtitle_tracks") setSubtitleRev((n) => n + 1);
        const t = map[(payload as { table: string }).table];
        if (t) void refresh(t);
      });
      ch.on("broadcast", { event: "reaction" }, ({ payload }) => showReaction(payload as Reaction));
      ch.on("broadcast", { event: "signal" }, ({ payload }) => {
        const p = payload as { from: string; data: Signal };
        if (p.from !== meId) void voiceRef.current?.receive(p.data);
      });
      ch.on("presence", { event: "sync" }, () => {
        if (!current()) return;
        const out: Record<string, Presence> = {};
        for (const [key, metas] of Object.entries(ch.presenceState<Presence>())) {
          // Two tabs open? The one that is watching counts.
          out[key] = metas.reduce((a, b) => (RANK.indexOf(b.status) > RANK.indexOf(a.status) ? b : a));
        }
        setPresences(out);
      });
      ch.subscribe((status) => {
        if (!current()) return;
        if (status === "SUBSCRIBED") {
          const again = attempts > 0 || !live.current;
          attempts = 0; live.current = true;
          setConnection("live");
          void ch.track(presenceRef.current);
          if (again) {
            // Anything could have happened while we were away.
            void calibrate(); void fetchPlayback(); sendReport();
            void refresh("members"); void refresh("nights"); void refresh("sources"); void refresh("watchlist");
            void db.from("messages").select("*").eq("room_id", roomId).order("created_at", { ascending: false }).limit(30)
              .then(({ data: rows }: { data: Message[] | null }) => rows && addMessages(rows));
            voiceRef.current?.nudge();
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") lost();
      });
    };
    const lost = () => {
      if (disposed) return;
      live.current = false;
      setConnection("reconnecting");
      setPresences({});
      clearTimeout(retry);
      retry = setTimeout(connect, Math.min(12_000, 600 * 2 ** attempts++));
    };
    const showReaction = (r: Reaction) => {
      setReactions((x) => [...x.slice(-20), r]);
      setTimeout(() => setReactions((x) => x.filter((y) => y.id !== r.id)), 4000);
    };
    const online = () => { attempts = Math.max(1, attempts); void connect(); };
    const offline = () => { if (disposed) return; live.current = false; attempts = Math.max(1, attempts); setConnection("reconnecting"); setPresences({}); };
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      if (live.current) void fetchPlayback(); else online();
    };
    void connect();
    addEventListener("online", online);
    addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    // Safety nets: a missed broadcast, and slow clock drift.
    const poll = setInterval(() => { if (live.current && playback.current.playing && presenceRef.current.status !== "lobby") void fetchPlayback(); }, 45_000);
    const recal = setInterval(() => { if (live.current && document.visibilityState === "visible") void calibrate(); }, 600_000);
    return () => {
      disposed = true;
      clearTimeout(retry); clearInterval(poll); clearInterval(recal);
      removeEventListener("online", online); removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
      const ch = channel.current; channel.current = null; live.current = false;
      if (ch) void db.removeChannel(ch);
    };
  }, [db, roomId, meId, applyPlayback, addMessages, refresh, fetchPlayback, calibrate, sendReport]);

  useEffect(() => meterPage(), []);

  // ── presence ──────────────────────────────────────────────────────────
  const setPresence = useCallback((p: Partial<Presence>) => {
    const next = { ...presenceRef.current, ...p };
    if (next.status === presenceRef.current.status && next.voice === presenceRef.current.voice && next.muted === presenceRef.current.muted) return;
    presenceRef.current = next;
    setPresenceState(next);
    if (live.current) void channel.current?.track(next);
  }, []);

  // If someone closes the tab mid-buffer, do not leave the other waiting for a ghost.
  const held = data.playback.held;
  const partnerThere = Boolean(partnerPresence);
  useEffect(() => {
    if (!held || partnerThere || connection !== "live") return;
    const t = setTimeout(() => { void db.rpc("stop_waiting", { p_room: roomId }).then(({ data: s }: { data: PlaybackState | null }) => applyPlayback(s)); }, 4000);
    return () => clearTimeout(t);
  }, [held, partnerThere, connection, db, roomId, applyPlayback]);

  // ── commands ──────────────────────────────────────────────────────────
  const command = useCallback<Ctx["command"]>(async (action, o = {}) => {
    const s = playback.current;
    if (action === "pause") {   // feels instant; the server's answer replaces this
      playback.current = { ...s, playing: false, held: false, position: o.position ?? s.position };
      setDataState((d) => ({ ...d, playback: playback.current }));
    }
    const { data: next, error } = await db.rpc("set_playback", {
      p_room: roomId, p_action: action, p_source: o.source ?? s.source_id, p_position: o.position ?? null,
    });
    if (error) {
      toast(error.message.includes("source_unavailable") ? "That film is not ready to play." : "That did not reach the room. We will try to reconnect.", "bad");
      playback.current = { ...playback.current, version: -1 };
      void fetchPlayback();
      return false;
    }
    applyPlayback(next as PlaybackState);
    return true;
  }, [db, roomId, applyPlayback, fetchPlayback, toast]);

  const report = useCallback((value: boolean, position: number) => {
    const source = playback.current.source_id;
    if (!source) return;
    if (buffering.current?.source === source && buffering.current.value === value) return;
    buffering.current = { source, value, position };
    sendReport();
  }, [sendReport]);

  const stopWaiting = useCallback(async () => {
    const { data: s } = await db.rpc("stop_waiting", { p_room: roomId });
    applyPlayback(s as PlaybackState | null);
  }, [db, roomId, applyPlayback]);

  // ── chat & reactions ──────────────────────────────────────────────────
  const sendMessage = useCallback(async (body: string) => {
    const { data: m, error } = await db.from("messages").insert({ room_id: roomId, user_id: meId, body }).select().single();
    if (error) { toast("Message not sent. Check your connection.", "bad"); return false; }
    addMessages([m as Message]);
    return true;
  }, [db, roomId, meId, addMessages, toast]);

  const oldest = data.messages[0]?.created_at;
  const loadOlder = useCallback(async () => {
    if (!oldest) return false;
    const { data: rows } = await db.from("messages").select("*").eq("room_id", roomId).lt("created_at", oldest).order("created_at", { ascending: false }).limit(40);
    addMessages((rows ?? []) as Message[]);
    return (rows?.length ?? 0) === 40;
  }, [db, roomId, oldest, addMessages]);

  const react = useCallback((emoji: string) => {
    const r = { id: crypto.randomUUID(), emoji, from: meId };
    setReactions((x) => [...x.slice(-20), r]);
    setTimeout(() => setReactions((x) => x.filter((y) => y.id !== r.id)), 4000);
    if (live.current) void channel.current?.send({ type: "broadcast", event: "reaction", payload: r });
  }, [meId]);

  // ── voice ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!partnerId) return;
    let lastError: string | null = null;
    const v = new Voice(meId > partnerId, (signal) => {
      if (live.current) void channel.current?.send({ type: "broadcast", event: "signal", payload: { from: meId, data: signal } });
    }, (v) => { if (v.error && v.error !== lastError) toast(v.error, "bad"); lastError = v.error; setVoiceState(v); }, setSpeaking);
    voiceRef.current = v;
    const leave = () => v.stop();
    addEventListener("pagehide", leave);
    return () => { removeEventListener("pagehide", leave); v.stop(); voiceRef.current = null; };
  }, [meId, partnerId, toast]);
  useEffect(() => { setPresence({ voice: voiceState.on, muted: voiceState.muted }); }, [voiceState.on, voiceState.muted, setPresence]);

  const voice = useMemo(() => ({
    ...voiceState,
    start: () => void voiceRef.current?.start(), stop: () => voiceRef.current?.stop(),
    setMuted: (m: boolean) => voiceRef.current?.setMuted(m), setCamera: (c: boolean) => void voiceRef.current?.setCamera(c),
    setVolume: (v: number) => voiceRef.current?.setVolume(v),
  }), [voiceState]);

  const serverNow = useCallback(() => Date.now() + offset.current, []);
  const setChatOpen = useCallback((open: boolean) => { chatOpen.current = open; if (open) setUnread(0); }, []);

  const value: Ctx = {
    ...data, meId, guest, email, me, partner, connection, partnerPresence, presence, setPresence, serverNow,
    command, report, stopWaiting, refresh, sendMessage, loadOlder, unread, setChatOpen, react, reactions, toast, toasts, voice, speaking, subtitleRev,
  };
  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>;
}
