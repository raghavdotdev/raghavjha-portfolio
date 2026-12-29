import "server-only";
import { createHmac } from "node:crypto";
import type { Playable, Source } from "./types";
import { streamProviders, hasStorage } from "./env";
import { signGet } from "./storage";

/** A source's row plus server-only columns. */
export type SourceRow = Source & { provider_config: string | null };
type Resolver = (s: SourceRow) => Promise<Omit<Playable, "id" | "subtitles">>;

const archiveUrl = (item: string, file: string) =>
  `https://archive.org/download/${encodeURIComponent(item)}/${file.split("/").map(encodeURIComponent).join("/")}`;

/**
 * One function per place a film can come from. Adding a new kind of source means adding an
 * entry here; nothing in the player, the sync engine or the UI needs to know.
 */
const resolvers: Record<Source["provider"], Resolver> = {
  bundled: async (s) => ({ kind: s.kind, url: s.ref, variants: [] }),
  direct: async (s) => ({ kind: s.kind, url: s.ref, variants: [] }),
  local: async () => ({ kind: "file", url: "", variants: [] }),

  archive: async (s) => {
    const variants = s.renditions.filter((r) => r.ref).map((r) => ({ height: r.height, kbps: r.kbps, url: archiveUrl(s.ref, r.ref!) }));
    if (!variants.length) throw new Error("This Internet Archive item has no playable file.");
    return { kind: "mp4", url: variants[variants.length - 1].url, variants };
  },

  storage: async (s) => {
    if (!hasStorage()) throw new Error("File storage is not configured on this server.");
    // HLS playlists go through our own route so each segment link can be signed individually.
    return s.kind === "hls"
      ? { kind: "hls", url: `/api/media/${s.id}/master.m3u8`, variants: [] }
      : { kind: "mp4", url: await signGet(s.ref), variants: [] };
  },

  configured: async (s) => {
    const p = streamProviders().find((x) => x.id === s.provider_config);
    if (!p) throw new Error("This streaming provider is no longer configured.");
    const expires = Math.floor(Date.now() / 1000) + p.ttlSeconds;
    const secret = p.secretEnv ? process.env[p.secretEnv] : undefined;
    if (p.secretEnv && !secret) throw new Error(`${p.name} is missing its signing key.`);
    const token = secret ? createHmac("sha256", secret).update(`${s.ref}${expires}`).digest("hex") : "";
    const url = p.url.replaceAll("{ref}", s.ref.split("/").map(encodeURIComponent).join("/"))
      .replaceAll("{expires}", String(expires)).replaceAll("{token}", token);
    return { kind: p.kind, url, variants: [] };
  },
};

export async function resolve(s: SourceRow): Promise<Playable> {
  if (s.status !== "ready") throw new Error("This film is not ready to play yet.");
  const base = await resolvers[s.provider](s);
  return {
    id: s.id, ...base,
    subtitles: s.subtitles.map((t, i) => ({
      lang: t.lang, label: t.label, url: s.provider === "bundled" ? t.ref : `/api/subtitles/${s.id}/${i}`,
    })),
  };
}

export { archiveUrl };
