import type { Playable } from "./types";

/** One playable address for a film. Several with a `quality` each let the player switch size. */
export interface MediaSource {
  id: string;
  title: string;
  url: string;
  type: "mp4" | "hls";
  /** Height in lines (360, 720…). Leave out for HLS, whose playlist lists its own. */
  quality?: number;
  timeline?: "event" | "seekable";
  /** kbit/s. Drives the data counter and estimates. */
  bitrate?: number;
}

export interface MediaProvider<Film> {
  id: string;
  name: string;
  getSources(film: Film): Promise<MediaSource[]>;
}

/** Says what is wrong with an address someone typed, or null. Plain http is for local development only. */
export function mediaUrlProblem(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return "That does not look like a full link."; }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "localhost")) return "Links must start with https://";
  if (u.username || u.password) return "That link has a password in it. Both of you would see it.";
  return raw.length > 2000 ? "That link is too long." : null;
}

/** Only web video: our own paths or http(s). Anything else cannot go into a <video>. */
const playable = (s: MediaSource) => (s.type === "mp4" || s.type === "hls") && /^(https?:\/\/|\/(?!\/))/i.test(s.url);

/**
 * Where films can come from. Each film names its provider, so only that one is asked and its
 * error reaches the viewer, rather than every provider being tried and failures swallowed.
 */
export class MediaProviderRegistry<Film> {
  private providers = new Map<string, MediaProvider<Film>>();

  register(provider: MediaProvider<Film>) {
    if (this.providers.has(provider.id)) throw new Error(`Media provider "${provider.id}" is already registered.`);
    this.providers.set(provider.id, provider);
    return this;
  }

  async getSources(providerId: string, film: Film): Promise<MediaSource[]> {
    const p = this.providers.get(providerId);
    if (!p) throw new Error("This film comes from a source this server does not know.");
    const sources = (await p.getSources(film)).filter(playable);
    if (!sources.length) throw new Error(`${p.name} has no playable video for this film.`);
    return sources;
  }
}

/** Shapes a provider's answer for the synced player. */
export function toPlayable(sources: MediaSource[]): Pick<Playable, "kind" | "url" | "variants" | "timeline"> {
  const hls = sources.find((s) => s.type === "hls");
  if (hls) return { kind: "hls", url: hls.url, variants: [], ...(hls.timeline ? {timeline:hls.timeline} : {}) };
  const variants = sources.flatMap((s) => (s.quality ? [{ height: s.quality, kbps: s.bitrate ?? 0, url: s.url }] : [])).sort((a, b) => a.height - b.height);
  return { kind: "mp4", url: variants.at(-1)?.url ?? sources[0].url, variants };
}

