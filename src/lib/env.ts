import "server-only";
import { z } from "zod";

const Provider = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), name: z.string(), kind: z.enum(["hls", "mp4"]),
  /** Placeholders: {ref} {expires} {token}, and {quality} when `qualities` is set */
  url: z.string().url().startsWith("https://"),
  secretEnv: z.string().optional(), ttlSeconds: z.number().int().min(60).default(21600),
  /** MP4 only: the sizes this service offers. HLS playlists list their own. */
  qualities: z.array(z.object({ height: z.number().int().positive(), kbps: z.number().positive() })).min(1).optional(),
}).refine((p) => !p.qualities || (p.kind === "mp4" && p.url.includes("{quality}")), "qualities needs kind mp4 and {quality} in the url");
export type ConfiguredProvider = z.infer<typeof Provider>;

export function streamProviders(): ConfiguredProvider[] {
  const raw = process.env.STREAM_PROVIDERS;
  if (!raw) return [];
  try { return z.array(Provider).parse(JSON.parse(raw)); }
  catch (e) { console.error("STREAM_PROVIDERS is not valid and was ignored:", e); return []; }
}
export const hasStorage = () => Boolean(process.env.S3_ENDPOINT && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY);
export const hasTmdb = () => Boolean(process.env.TMDB_READ_TOKEN);
