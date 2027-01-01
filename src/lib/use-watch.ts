"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRoom } from "@/components/room-provider";
import { getData, useData } from "./data-usage";
import { bufferedAhead, Player, PLAYER_IDLE, type Quality } from "./player";
import { correction, expectedPosition } from "./sync";
import type { Playable, Source } from "./types";
import { supabase } from "./supabase/client";

/**
 * Keeps one <video> matched to the room's shared playhead.
 *
 * Four times a second it compares "where the film is here" with "where the room says it should
 * be" and does the least disruptive thing that closes the gap. It also tells the room when this
 * screen cannot keep up, so the server can hold both.
 */
export function useWatch(video: HTMLVideoElement | null, source: Source | null) {
  const room = useRoom();
  const { playback, serverNow, command, report, setPresence, connection } = room;
  const roomId = room.room.id;
  const lowData = useData().lowData;
  const [snap, setSnap] = useState(PLAYER_IDLE);
  const [needsTap, setNeedsTap] = useState(false);
  const [stalled, setStalled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [playable, setPlayable] = useState<Playable | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [drift, setDrift] = useState(0);
  const player = useRef<Player | null>(null);
  const el = useRef(video);
  useEffect(() => { el.current = video; }, [video]);
  const state = useRef(playback);
  useEffect(() => { state.current = playback; }, [playback]);

  const s = useRef({ ready: "", stalled: true, notReadySince: 0, ourPause: false, nudging: false, seekAt: 0, seekLead: 0, needsTap: false, endedVersion: -1, alignedVersion: -1, playPending: false });

  useEffect(() => {
    if (!video) return;
    const p = (player.current = new Player(video, setSnap));
    return () => { p.destroy(); player.current = null; };
  }, [video]);

  // ── load whatever the room has chosen ─────────────────────────────────
  const sourceId = source?.id ?? null;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!sourceId || !video) return;
    let stop = false;
    Object.assign(s.current, { ready: "", stalled: true, notReadySince: 0, nudging: false, seekAt: 0, seekLead: 0 });
    (async () => {
      setStalled(true); setError(null); setPlayable(null); setFile(null);
      report(true, state.current.position);
      try {
        const r = await fetch(`/api/sources/${sourceId}`);
        const j = await r.json();
        if (stop) return;
        if (!r.ok) throw new Error(j.error);
        setPlayable(j as Playable);
      } catch (e) {
        if (stop) return;
        if (e instanceof TypeError) { setTimeout(() => !stop && setAttempt((n) => n + 1), 3000); return; }
        setError((e as Error).message);
      }
    })();
    return () => { stop = true; };
  }, [sourceId, video, report, attempt]);

  const renditions = source?.renditions;
  const loadedKey = useRef("");
  useEffect(() => {
    if (!playable || !player.current || playable.id !== sourceId || (playable.kind === "file" && !file)) return;
    const key = `${playable.id}:${attempt}:${file?.name ?? ""}`;
    if (loadedKey.current === key) return;
    loadedKey.current = key;
    const preferenceKey="afterhours:provider-quality:"+playable.id;
    const selectedHeight=Number(sessionStorage.getItem(preferenceKey));
    sessionStorage.removeItem(preferenceKey);
    const saved = sessionStorage.getItem("afterhours:quality");
    // A provider selection is a one-time local quality request. Respect the
    // viewer's low-data setting and leave other viewers' preferences independent.
    const selected=playable.variants.some(v=>v.height===selectedHeight && selectedHeight>0);
    const quality: Quality = selected ? (getData().lowData && selectedHeight>360 ? "auto" : selectedHeight) :
      saved && saved !== "auto" ? Number(saved) : "auto";
    s.current.ready = playable.id;
    void player.current.load(playable, {
      startAt: expectedPosition(state.current, serverNow()), quality, lowData: getData().lowData, renditions: renditions ?? [], file: file ?? undefined,
    });
  }, [playable, file, sourceId, renditions, attempt, serverNow]);
  useEffect(() => { loadedKey.current = ""; }, [video]);
  useEffect(() => { player.current?.setLowData(lowData); }, [lowData]);

  // ── the loop ──────────────────────────────────────────────────────────
  const tryPlay = useCallback(async (v: HTMLVideoElement) => {
    if (s.current.playPending) return;
    s.current.playPending = true;
    try {
      await v.play();
      if (s.current.needsTap) { s.current.needsTap = false; setNeedsTap(false); }
    } catch (e) {
      if ((e as Error).name === "NotAllowedError" && !s.current.needsTap) { s.current.needsTap = true; setNeedsTap(true); }
    } finally { s.current.playPending = false; }
  }, []);

  const tick = useCallback(() => {
    const v = el.current, st = state.current, c = s.current;
    if (!v || !st.source_id || c.ready !== st.source_id) return;
    const now = serverNow();
    const growing = player.current?.snapshot.growing === true;
    const duration = growing ? (player.current?.snapshot.publishedEnd ?? (Number.isFinite(v.duration) ? v.duration : 0)) : Number.isFinite(v.duration) ? v.duration : player.current?.snapshot.publishedEnd ?? 0;
    const target = Math.max(0, expectedPosition(st, now));
    const wanted = st.playing && !st.held;
    const atEnd = !growing && duration > 0 && target >= duration - 0.15;

    // 1. Can this screen keep playing?
    const ahead = bufferedAhead(v);
    const nearEnd = !growing && duration > 0 && v.currentTime + ahead >= duration - 0.5;
    const comfortable = !c.needsTap && !v.seeking && v.readyState >= 3 && (v.readyState === 4 || ahead >= 3 || nearEnd);
    const starved = v.readyState < 3 || c.needsTap;
    if (starved && !atEnd) c.notReadySince ||= Date.now(); else c.notReadySince = 0;
    if (!c.stalled && c.notReadySince && Date.now() - c.notReadySince > 600) {
      c.stalled = true; setStalled(true); report(true, v.currentTime);
    } else if (c.stalled && (comfortable || atEnd) && Math.abs(v.currentTime - target) < 20) {
      c.stalled = false; setStalled(false); report(false, v.currentTime);
    }

    // 2. The film is over.
    if (st.playing && atEnd) {
      if (c.endedVersion !== st.version) { c.endedVersion = st.version; void command("pause", { position: duration }); }
      return;
    }
    if (!duration) return;
    // Do not seek to an ungenerated segment or report the growing edge as a completed film.
    if (growing && target >= duration - 0.15) {
      if (!c.stalled) { c.stalled = true; setStalled(true); report(true, v.currentTime); }
      return;
    }

    // 3. Paused or waiting: sit exactly on the shared frame.
    if (!wanted || now < Date.parse(st.effective_at) - 20) {
      if (!v.paused) { c.ourPause = true; v.pause(); }
      if (v.playbackRate !== 1) v.playbackRate = 1;
      // Aim for the exact frame once per command; only keep trying if clearly off, since some
      // browsers snap to the nearest frame and would otherwise seek forever.
      const off = Math.abs(v.currentTime - target);
      if (!v.seeking && off > (c.alignedVersion === st.version ? 0.1 : 0.01) && Date.now() - c.seekAt > 400) {
        c.alignedVersion = st.version; c.seekAt = Date.now(); v.currentTime = Math.min(target, duration);
      }
      return;
    }

    // 4. Playing: stay together.
    if (v.paused) void tryPlay(v);
    if (v.seeking || v.readyState < 3 || v.paused) return;
    if (c.seekLead < 0) c.seekLead = Math.min(4, (Date.now() - c.seekAt) / 1000);   // how long the last jump took
    const d = v.currentTime - target;
    const fix = correction(d, c.nudging);
    if (fix.type === "seek") {
      if (Date.now() - c.seekAt < 2000) return;
      c.seekAt = Date.now(); c.nudging = false;
      v.playbackRate = 1;
      v.currentTime = Math.min(duration, target + Math.max(0, c.seekLead));
      c.seekLead = -1;
    } else if (fix.type === "rate") { c.nudging = true; if (Math.abs(v.playbackRate - fix.rate) > 0.004) v.playbackRate = fix.rate; }
    else if (v.playbackRate !== 1) { c.nudging = false; v.playbackRate = 1; }
    else c.nudging = false;
    setDrift((p) => (Math.abs(p - d) > 0.03 ? Math.round(d * 100) / 100 : p));
  }, [serverNow, report, command, tryPlay]);

  useEffect(() => { const t = setInterval(tick, 250); return () => clearInterval(t); }, [tick]);
  // React to a new command at once, and again at the moment both screens are meant to start.
  useEffect(() => {
    const now = setTimeout(tick, 0);
    const wait = Date.parse(playback.effective_at) - serverNow();
    const later = wait > 0 && wait < 3000 ? setTimeout(tick, wait) : undefined;
    return () => { clearTimeout(now); clearTimeout(later); };
  }, [playback, tick, serverNow]);

  // ── the pause button we did not draw: headphones, picture-in-picture, a phone call ──
  useEffect(() => {
    if (!video) return;
    const paused = () => {
      if (s.current.ourPause) { s.current.ourPause = false; return; }
      const st = state.current;
      if (video.ended || !video.src || video.error || !st.playing || st.held || s.current.stalled || s.current.ready !== st.source_id) return;
      void command("pause", { position: video.currentTime });
    };
    video.addEventListener("pause", paused);
    const ms = navigator.mediaSession;
    const set = (a: MediaSessionAction, f: MediaSessionActionHandler | null) => { try { ms?.setActionHandler(a, f); } catch { /* unsupported action */ } };
    const at = () => video.currentTime;
    set("play", () => void command("play"));
    set("pause", () => void command("pause", { position: at() }));
    set("seekbackward", () => void command("seek", { position: Math.max(0, at() - 10) }));
    const seek = (position: number) => {
      const p = player.current?.snapshot;
      const edge = p?.publishedEnd ?? (Number.isFinite(video.duration) ? video.duration : 0);
      if (!p?.growing || (edge > 0 && position < edge)) void command("seek", {position});
    };
    set("seekforward", () => seek(at() + 10));
    set("seekto", (d) => { if (d.seekTime != null) seek(d.seekTime); });
    return () => {
      video.removeEventListener("pause", paused);
      (["play", "pause", "seekbackward", "seekforward", "seekto"] as const).forEach((a) => set(a, null));
    };
  }, [video, command]);
  const title = source?.title, still = source?.still;
  useEffect(() => {
    if (!title || !("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist: "Afterhours", artwork: still ? [{ src: still }] : [] });
    return () => { navigator.mediaSession.metadata = null; };
  }, [title, still]);

  // ── tell the other person how this screen is doing ────────────────────
  const waitingForFile = playable?.kind === "file" && !file;
  const active = playback.playing;
  useEffect(() => {
    setPresence({ status: waitingForFile ? "file" : needsTap ? "tap" : stalled ? (active ? "buffering" : "loading") : active ? "watching" : "ready" });
  }, [waitingForFile, needsTap, stalled, active, setPresence]);
  useEffect(() => () => { setPresence({ status: "lobby" }); report(false, 0); }, [setPresence, report]);

  // ── remember where we got to ──────────────────────────────────────────
  const partnerWatching = Boolean(room.partnerPresence && room.partnerPresence.status !== "lobby");
  const leads = !partnerWatching || !room.partner || room.meId < room.partner.id;
  const save = useCallback(() => {
    if (!video || !sourceId || !(video.duration > 0) || s.current.ready !== sourceId) return;
    if (player.current?.snapshot.growing) return; // The eventual film duration is not known yet.
    const position = Math.min(video.duration, expectedPosition(state.current, serverNow()));
    if (position < 5) return;
    void supabase().rpc("save_progress", { p_room: roomId, p_source: sourceId, p_position: position, p_duration: video.duration, p_together: partnerWatching }).then(() => {});
  }, [video, sourceId, roomId, partnerWatching, serverNow]);
  useEffect(() => {
    if (!leads || connection !== "live") return;
    if (!active) { save(); return; }
    const t = setInterval(save, 20_000);
    return () => clearInterval(t);
  }, [leads, active, connection, save]);

  return {
    snap, needsTap, stalled, error: error ?? snap.error, playable, waitingForFile, drift, setFile, save,
    setQuality: (q: Quality) => { sessionStorage.setItem("afterhours:quality", String(q)); player.current?.setQuality(q); },
    setAudio: (id: number) => player.current?.setAudio(id),
    retry: () => { if (snap.status === "error") player.current?.tryAgain(); else setAttempt((n) => n + 1); setError(null); },
    /** Must be called straight from a tap so the browser allows sound. */
    tapIn: () => {
      if (!video) return;
      s.current.ourPause = true;
      void video.play().then(() => {
        s.current.needsTap = false; setNeedsTap(false);
        const st = state.current;
        if (!st.playing || st.held) { s.current.ourPause = true; video.pause(); } else s.current.ourPause = false;
        tick();
      }).catch(() => {});
    },
  };
}

