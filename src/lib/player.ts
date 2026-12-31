"use client";
import type HlsType from "hls.js";
import type { Playable, Rendition } from "./types";
import { addUsage } from "./data-usage";
import { labelLevels, pickUnder } from "./quality";

export type Quality = "auto" | number;
export type PlayerSnapshot = {
  status: "idle" | "loading" | "ready" | "error"; error: string | null; reconnecting: boolean;
  levels: { height: number; kbps: number }[]; quality: Quality; activeHeight: number | null;
  audioTracks: { id: number; label: string }[]; audioTrack: number;
  growing: boolean; publishedEnd: number | null;
};
export const PLAYER_IDLE: PlayerSnapshot = {
  status: "idle", error: null, reconnecting: false, levels: [], quality: "auto", activeHeight: null, audioTracks: [], audioTrack: -1, growing: false, publishedEnd: null,
};

const languageName = (code?: string) => {
  if (!code || code === "und") return null;
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? null; } catch { return null; }
};

export function bufferedAhead(v: HTMLVideoElement) {
  for (let i = 0; i < v.buffered.length; i++) {
    if (v.buffered.start(i) <= v.currentTime + 0.25 && v.buffered.end(i) > v.currentTime) return v.buffered.end(i) - v.currentTime;
  }
  return 0;
}

/** Loads one film into one <video>, whatever kind it is, and keeps it loading on bad networks. */
export class Player {
  snapshot = PLAYER_IDLE;
  private hls: HlsType | null = null;
  private src: Playable | null = null;
  private labels: number[] = [];
  private lowData = true;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private mediaErrors = 0;
  private resumeAt = 0;
  private bufferedBefore = 0;
  private kbps = 0;
  private objectUrl: string | null = null;
  private lastProgress = 0;
  private stallTimer: ReturnType<typeof setInterval>;
  private off: (() => void)[] = [];
  private token = 0;

  constructor(private video: HTMLVideoElement, private onChange: (s: PlayerSnapshot) => void) {
    const on = <K extends keyof HTMLMediaElementEventMap>(e: K, f: () => void) => {
      video.addEventListener(e, f); this.off.push(() => video.removeEventListener(e, f));
    };
    on("loadedmetadata", () => {
      if (this.hls || !this.src) return;
      if (this.resumeAt > 0 && Math.abs(video.currentTime - this.resumeAt) > 0.5) video.currentTime = this.resumeAt;
      this.set({ status: "ready", activeHeight: this.snapshot.activeHeight ?? (video.videoHeight || null) });
    });
    on("ended", () => { if (!this.hls && this.snapshot.growing) this.set({ growing: false }); });
    on("progress", () => { this.lastProgress = Date.now(); this.meterFile(); });
    on("canplay", () => { if (!this.hls) { this.attempts = 0; this.set({ reconnecting: false }); } });
    on("error", () => { if (!this.hls && this.src) this.recoverFile(); });
    const online = () => { if (this.snapshot.reconnecting) { clearTimeout(this.retry); this.reload(); } };
    addEventListener("online", online);
    this.off.push(() => removeEventListener("online", online));
    // Browsers can sit on a dead MP4 connection forever without raising an error.
    this.stallTimer = setInterval(() => {
      if (this.hls || !this.src || this.src.kind === "file" || !navigator.onLine) return;
      if (video.readyState < 3 && this.snapshot.status !== "error" && Date.now() - this.lastProgress > 15_000) {
        this.lastProgress = Date.now();
        this.recoverFile();
      }
    }, 3000);
  }

  private set(p: Partial<PlayerSnapshot>) { this.snapshot = { ...this.snapshot, ...p }; this.onChange(this.snapshot); }

  async load(src: Playable, o: { startAt: number; quality: Quality; lowData: boolean; renditions: Rendition[]; file?: File }) {
    this.unload();
    const token = ++this.token;
    this.src = src; this.lowData = o.lowData; this.resumeAt = o.startAt; this.lastProgress = Date.now();
    this.set({ ...PLAYER_IDLE, status: "loading", quality: o.quality, growing: src.kind === "hls" && src.url.startsWith("/api/reviewed-hls/") && src.timeline !== "seekable" });
    if (src.kind === "file") {
      if (!o.file) return;
      this.objectUrl = URL.createObjectURL(o.file);
      this.video.src = this.objectUrl;
      return;
    }
    if (src.kind === "mp4") {
      const list = src.variants.length ? src.variants : [];
      this.set({ levels: list.map(({ height, kbps }) => ({ height, kbps })) });
      this.kbps = o.renditions[0]?.kbps ?? 0;
      this.playFile(this.variantFor(o.quality));
      return;
    }
    const Hls = (await import("hls.js")).default;
    if (token !== this.token) return;
    if (!Hls.isSupported()) {   // older iPhones: the system player handles HLS on its own
      this.kbps = pickUnder(o.renditions, 480)?.kbps ?? 0;
      this.video.src = src.url;
      return;
    }
    const hls = (this.hls = new Hls({
      autoStartLoad: false, startPosition: o.startAt,
      maxBufferLength: o.lowData ? 30 : 60, maxMaxBufferLength: o.lowData ? 45 : 120,
      backBufferLength: 90, abrEwmaDefaultEstimate: 700_000,
    }));
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      this.labels = labelLevels(hls.levels);
      this.set({
        levels: hls.levels.map((l, i) => ({ height: this.labels[i], kbps: Math.round((l.averageBitrate || l.bitrate) / 1000) })).sort((a, b) => a.height - b.height),
      });
      this.applyHlsQuality(this.snapshot.quality, true);
      hls.startLoad(this.resumeAt);
    });
    hls.on(Hls.Events.LEVEL_LOADED, (_, event) => {
      if (src.url.startsWith("/api/reviewed-hls/")) this.set({ growing: event.details.live, publishedEnd: event.details.edge });
      if (this.snapshot.status === "loading") this.set({ status: "ready" });
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, (_, d) => this.set({ activeHeight: this.labels[d.level] ?? null }));
    const tracks = () => this.set({
      audioTracks: hls.audioTracks.map((t, i) => ({ id: i, label: languageName(t.lang) ?? t.name ?? `Track ${i + 1}` })), audioTrack: hls.audioTrack,
    });
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, tracks);
    hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, tracks);
    hls.on(Hls.Events.FRAG_LOADED, (_, d) => {
      addUsage("video", d.frag.stats.loaded || d.payload.byteLength);
      this.attempts = 0;
      if (this.snapshot.reconnecting) this.set({ reconnecting: false });
    });
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && this.mediaErrors++ < 3) { hls.recoverMediaError(); return; }
      if (d.type !== Hls.ErrorTypes.NETWORK_ERROR) { this.set({ status: "error", error: "This video could not be decoded by your browser." }); return; }
      const code = d.response?.code ?? 0;
      if (code >= 400 && code < 500 && this.attempts >= 2) {
        this.set({ status: "error", reconnecting: false, error: "This film is no longer available from its source." });
        return;
      }
      this.schedule();
    });
    hls.loadSource(src.url);
    hls.attachMedia(this.video);
  }

  setQuality(q: Quality) {
    if (q === this.snapshot.quality) return;
    this.set({ quality: q });
    if (this.hls) this.applyHlsQuality(q, false);
    else this.switchFile(q);
  }
  setLowData(low: boolean) {
    this.lowData = low;
    if (this.hls) {
      this.hls.config.maxBufferLength = low ? 30 : 60;
      this.hls.config.maxMaxBufferLength = low ? 45 : 120;
      if (this.snapshot.quality === "auto") this.applyHlsQuality("auto", false);
    } else if (this.snapshot.quality === "auto") this.switchFile("auto");
  }
  setAudio(id: number) { if (this.hls) this.hls.audioTrack = id; }

  private capIndex(cap: number) {
    const pick = pickUnder(this.labels.map((height, i) => ({ height, i })), cap);
    return pick?.i ?? -1;
  }
  private applyHlsQuality(q: Quality, initial: boolean) {
    const hls = this.hls;
    if (!hls || !this.labels.length) return;
    if (q === "auto") {
      hls.autoLevelCapping = this.lowData ? this.capIndex(360) : -1;
      if (initial) hls.startLevel = this.lowData ? hls.autoLevelCapping : -1;
      else hls.loadLevel = -1;
      return;
    }
    const i = this.capIndex(q);
    hls.autoLevelCapping = -1;
    if (initial) hls.startLevel = i;
    // Going up should be visible soon; going down keeps what is already paid for.
    if (!initial && i > hls.loadLevel) hls.nextLevel = i; else hls.loadLevel = i;
  }
  private variantFor(q: Quality) {
    return pickUnder(this.src!.variants, q === "auto" ? (this.lowData ? 360 : 1080) : q);
  }
  /** MP4s have one file per size, so changing size means loading another at the same second. */
  private switchFile(q: Quality) {
    if (!this.src?.variants.length) return;
    const v = this.variantFor(q);
    if (!v || v.url === this.video.currentSrc) return;
    this.resumeAt = this.video.currentTime || this.resumeAt;
    this.playFile(v);
  }
  private playFile(v?: { url: string; height: number; kbps: number }) {
    if (v) { this.kbps = v.kbps; this.set({ activeHeight: v.height }); }
    this.bufferedBefore = 0;
    this.video.src = v?.url ?? this.src!.url;
    this.video.load();
  }

  /** The browser does not say how many bytes an MP4 used, so go by seconds buffered × bitrate. */
  private meterFile() {
    if (this.hls || !this.src || this.src.kind === "file") return;
    let s = 0;
    for (let i = 0; i < this.video.buffered.length; i++) s += this.video.buffered.end(i) - this.video.buffered.start(i);
    if (s > this.bufferedBefore) addUsage("video", ((s - this.bufferedBefore) * this.kbps * 1000) / 8);
    this.bufferedBefore = s;
  }

  private recoverFile() {
    if (this.src?.kind === "file") { this.set({ status: "error", error: "Your browser cannot play this file. MP4 (H.264) works everywhere." }); return; }
    if (this.attempts >= 5 && navigator.onLine) { this.set({ status: "error", reconnecting: false, error: "This film is not loading from its source. Try again later or pick another." }); return; }
    if (this.video.currentTime > 0) this.resumeAt = this.video.currentTime;
    this.schedule();
  }
  private schedule() {
    this.set({ reconnecting: true });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.reload(), Math.min(10_000, 700 * 2 ** this.attempts++));
  }
  private reload() {
    if (!this.src) return;
    if (!navigator.onLine) { this.schedule(); return; }
    if (this.hls) {
      if (this.video.currentTime > 0) this.resumeAt = this.video.currentTime;
      // Signed links expire, so after a couple of failures fetch the playlist again too.
      if (this.attempts > 2 || !this.labels.length) this.hls.loadSource(this.src.url);
      else this.hls.startLoad(this.resumeAt);
    } else { this.bufferedBefore = 0; this.video.src = this.video.currentSrc || this.src.url; this.video.load(); }
  }
  tryAgain() { this.attempts = 0; this.mediaErrors = 0; this.set({ status: "loading", error: null, reconnecting: true }); this.reload(); }

  private unload() {
    clearTimeout(this.retry);
    this.hls?.destroy(); this.hls = null;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.src = null; this.labels = []; this.attempts = 0; this.mediaErrors = 0; this.bufferedBefore = 0; this.kbps = 0;
    this.video.removeAttribute("src");
    this.video.load();
  }
  destroy() { this.token++; this.unload(); this.off.forEach((f) => f()); clearInterval(this.stallTimer); }
}

