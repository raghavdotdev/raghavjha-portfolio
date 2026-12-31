import "server-only";
import { createHmac } from "node:crypto";
import type { Playable, Source } from "./types";
import { streamProviders, hasStorage, reviewedStreamConfig } from "./env";
import { MediaProviderRegistry, toPlayable, type MediaSource } from "./media-registry";
import { signGet } from "./storage";
import { isReviewedStream, reviewedPlaybackMode } from "./reviewed-stream";

/** A source's row plus server-only columns. */
export type SourceRow = Source & { provider_config: string | null; rights_confirmed: boolean };

export const archiveUrl = (item: string, file: string) =>
  `https://archive.org/download/${encodeURIComponent(item)}/${file.split("/").map(encodeURIComponent).join("/")}`;

const one = (s: SourceRow, url: string, type = s.kind as MediaSource["type"]): MediaSource[] => [{ id: s.id, title: s.title, url, type }];

/** One MP4 per size, from the row's own list. */
const sizes = (s: SourceRow, url: (ref: string) => string): MediaSource[] => s.renditions.filter((r) => r.ref).map((r) => ({
  id: `${s.id}:${r.height}`, title: s.title, url: url(r.ref!), type: "mp4", quality: r.height, bitrate: r.kbps,
}));

/**
 * One entry per place a film can come from. Adding a new kind of source means registering it
 * here; nothing in the player, the sync engine or the UI needs to know.
 */
export const mediaRegistry = new MediaProviderRegistry<SourceRow>()
  .register({ id: "bundled", name: "The built-in library", getSources: async (s) => one(s, s.ref) })
  .register({ id: "direct", name: "This link", getSources: async (s) => one(s, s.ref) })
  .register({ id: "reviewed_torrent", name: "Reviewed progressive stream", getSources: async (s) => {
    if (!reviewedStreamConfig() || !isReviewedStream(s)) throw new Error("Progressive playback is unavailable. Use the reviewed import option.");
    const mode = await reviewedPlaybackMode(s);
    return mode.mode === "hls" ? one(s, `/api/reviewed-hls/${s.id}/index.m3u8`, "hls").map(row=>({...row,timeline:mode.timeline})) : one(s, `/api/reviewed-stream/${s.id}`);
  } })
  .register({
    id: "archive", name: "The Internet Archive",
    getSources: async (s) => sizes(s, (ref) => archiveUrl(s.ref, ref)),
  })
  // Linked to a TMDB film by an administrator, in the source manager.
  .register({ id: "managed", name: "This film's link", getSources: async (s) => (s.kind === "hls" ? one(s, s.ref) : sizes(s, (ref) => ref)) })
  .register({
    id: "storage", name: "Your storage",
    getSources: async (s) => {
      if (!hasStorage()) throw new Error("File storage is not configured on this server.");
      // HLS playlists go through our own route so each segment link can be signed individually.
      return one(s, s.kind === "hls" ? `/api/media/${s.id}/master.m3u8` : await signGet(s.ref));
    },
  })
  .register({
    id: "configured", name: "This streaming service",
    getSources: async (s) => {
      const p = streamProviders().find((x) => x.id === s.provider_config);
      if (!p) throw new Error("This streaming provider is no longer configured.");
      const expires = Math.floor(Date.now() / 1000) + p.ttlSeconds;
      const secret = p.secretEnv ? process.env[p.secretEnv] : undefined;
      if (p.secretEnv && !secret) throw new Error(`${p.name} is missing its signing key.`);
      const token = secret ? createHmac("sha256", secret).update(`${s.ref}${expires}`).digest("hex") : "";
      const url = p.url.replaceAll("{ref}", s.ref.split("/").map(encodeURIComponent).join("/"))
        .replaceAll("{expires}", String(expires)).replaceAll("{token}", token);
      if (!p.qualities) return one(s, url, p.kind);
      return p.qualities.map((q) => ({
        id: `${s.id}:${q.height}`, title: s.title, url: url.replaceAll("{quality}", String(q.height)), type: p.kind, quality: q.height, bitrate: q.kbps,
      }));
    },
  });

export async function resolve(s: SourceRow): Promise<Playable> {
  if (s.status !== "ready") throw new Error("This film is not ready to play yet.");
  // Your own copies never leave your devices, so there is no address to look up.
  const base = s.provider === "local" ? { kind: "file" as const, url: "", variants: [] } : toPlayable(await mediaRegistry.getSources(s.provider, s));
  return {
    id: s.id, ...base,
    subtitles: s.subtitles.map((t, i) => ({
      lang: t.lang, label: t.label, url: s.provider === "bundled" ? t.ref : `/api/subtitles/${s.id}/${i}`,
    })),
  };
}

