import { mediaUrlProblem } from "./media-registry";
import { labelLevels } from "./quality";
import type { Rendition } from "./types";

/** Checks run in the browser: it is what will play the film, and the server never has to fetch an address someone typed. */
export type VideoInfo = { duration: number; width: number; height: number; seekable: boolean };
export type Probe = { duration: number | null; renditions: Rendition[]; height: number | null };
export type Checked = { kind: "mp4" | "hls"; duration: number; renditions: Rendition[]; guessed: boolean };

export function probeVideo(src: string): Promise<VideoInfo> {
  return new Promise((ok, no) => {
    const v = document.createElement("video");
    const end = (f: () => void) => { clearTimeout(t); v.onloadedmetadata = v.onerror = null; f(); v.removeAttribute("src"); v.load(); };
    const t = setTimeout(() => end(() => no(new Error("That link took too long to answer."))), 25_000);
    v.preload = "metadata"; v.muted = true;
    v.onloadedmetadata = () => end(() => ok({
      duration: v.duration, width: v.videoWidth, height: v.videoHeight,
      seekable: v.seekable.length > 0 && v.seekable.end(v.seekable.length - 1) >= v.duration - 1,
    }));
    v.onerror = () => end(() => no(new Error("Your browser cannot play that. Check the link opens a video and allows playback on other sites.")));
    v.src = src;
  });
}
const sizeOf = (url: string) => fetch(url, { method: "HEAD" }).then((r) => (r.ok && Number(r.headers.get("content-length"))) || 0, () => 0);

/** Loads the real stream before saving anything, so nothing unplayable gets into the room. */
export async function probeLink(url: string, hls: boolean): Promise<Probe> {
  if (!hls) {
    const { duration, height } = await probeVideo(url);
    const size = await sizeOf(url);
    return { duration, height, renditions: size ? [{ height: labelLevels([{ width: 0, height }])[0], kbps: Math.round((size * 8) / duration / 1000), bytes: size }] : [] };
  }
  const Hls = (await import("hls.js")).default;
  if (!Hls.isSupported()) { const { duration, height } = await probeVideo(url); return { duration, height, renditions: [] }; }
  return new Promise((ok, no) => {
    const h = new Hls({ autoStartLoad: false });
    const v = document.createElement("video");
    let duration = 0;
    const end = (f: () => void) => { clearTimeout(t); h.destroy(); f(); };
    const t = setTimeout(() => end(() => no(new Error("That stream took too long to answer."))), 25_000);
    h.on(Hls.Events.MANIFEST_PARSED, () => { h.startLevel = 0; h.startLoad(); });
    h.on(Hls.Events.LEVEL_LOADED, (_, d) => {
      if (d.details.live) end(() => no(new Error("Live streams cannot be paused together. Use a finished video.")));
      else duration = d.details.totalduration;
    });
    // A playlist can load while its video is missing or locked, so wait for one real piece of picture.
    h.on(Hls.Events.FRAG_BUFFERED, (_, d) => {
      if (d.frag.type !== "main" || !duration) return;
      const labels = labelLevels(h.levels);
      const renditions = h.levels.map((l, i) => ({ height: labels[i], kbps: Math.round((l.averageBitrate || l.bitrate) / 1000) })).filter((r) => r.kbps > 0);
      end(() => ok({ duration, height: null, renditions }));
    });
    h.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) end(() => no(new Error("That stream could not be opened. It may be offline, protected, or not allow other sites."))); });
    h.loadSource(url); h.attachMedia(v);
  });
}

/** Used only when a host hides its file sizes, so the data counter still counts something sensible. */
const TYPICAL_KBPS: Record<number, number> = { 240: 300, 360: 600, 480: 1000, 720: 2200, 1080: 4500 };

/** Turns "these files are one film in several sizes" into named qualities, or says why they are not. */
export function groupMp4s(files: (VideoInfo & { url: string; size: number })[]): Checked {
  const nth = (i: number) => (files.length > 1 ? `File ${i + 1}` : "This file");
  files.forEach((f, i) => {
    if (!Number.isFinite(f.duration) || f.duration <= 0 || !f.height) throw new Error(`${nth(i)} has no finished video in it.`);
    if (!f.seekable) throw new Error(`${nth(i)} is on a host that does not allow skipping, so two screens could not stay together.`);
  });
  const lengths = files.map((f) => f.duration);
  if (Math.max(...lengths) - Math.min(...lengths) > 1) throw new Error("These files are different lengths, so they are not the same cut of the film. You would drift apart.");
  if (new Set(files.map((f) => f.height)).size < files.length) throw new Error("Two of these files are the same size. Use one link per quality.");
  const labels = labelLevels(files);
  const renditions = files.map((f, i) => ({
    height: labels[i], ref: f.url, ...(f.size ? { bytes: f.size } : {}),
    kbps: f.size ? Math.round((f.size * 8) / f.duration / 1000) : TYPICAL_KBPS[labels[i]] ?? 6000,
  })).sort((a, b) => a.height - b.height);
  return { kind: "mp4", duration: Math.min(...lengths), renditions, guessed: files.some((f) => !f.size) };
}

export async function checkLinks(kind: "mp4" | "hls", links: string[]): Promise<Checked> {
  const urls = links.map((u) => u.trim()).filter(Boolean);
  if (!urls.length) throw new Error("Add a link first.");
  for (const u of urls) { const p = mediaUrlProblem(u); if (p) throw new Error(p); }
  if (new Set(urls).size < urls.length) throw new Error("The same link is there twice.");
  if (kind === "hls") {
    const p = await probeLink(urls[0], true);
    return { kind, duration: p.duration ?? 0, renditions: p.renditions, guessed: false };
  }
  return groupMp4s(await Promise.all(urls.map(async (url) => {
    const [info, size] = await Promise.all([probeVideo(url), sizeOf(url)]);
    return { ...info, url, size };
  })));
}
