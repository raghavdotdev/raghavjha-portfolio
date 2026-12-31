import { fail, handler, requireUser } from "@/lib/api";
import { archiveSearchUrl, openCandidates } from "@/lib/archive-discovery";

type File = { name: string; size?: string; length?: string; height?: string; format?: string };

/** Looks up an Internet Archive item and lists the MP4s in it that a browser can play. */
export const GET = handler(async (req: Request) => {
  await requireUser();
  const params = new URL(req.url).searchParams;
  const query = params.get("q");
  if (query !== null) {
    if (query.trim().length < 2 || query.length > 150) return fail(400, "Enter a film title to search.");
    try {
      const r = await fetch(archiveSearchUrl(query), { signal: AbortSignal.timeout(10_000), next: { revalidate: 3600 } });
      if (!r.ok) return fail(502, "The Internet Archive is not answering right now.");
      const d = await r.json();
      return Response.json({ items: openCandidates(d.response?.docs) });
    } catch { return fail(502, "The Internet Archive search could not load. Try again later."); }
  }
  const raw = params.get("item") ?? "";
  const item = raw.match(/archive\.org\/(?:details|download)\/([^/?#]+)/)?.[1] ?? raw;
  if (!/^[\w.-]{2,120}$/.test(item)) return fail(400, "Paste an archive.org film link.");
  const r = await fetch(`https://archive.org/metadata/${item}`, { signal: AbortSignal.timeout(15_000), next: { revalidate: 3600 } });
  if (!r.ok) return fail(502, "The Internet Archive is not answering right now.");
  const d = await r.json();
  const files = (d.files ?? []) as File[];
  const byHeight = new Map<number, { height: number; kbps: number; bytes: number; ref: string }>();
  let duration = 0;
  for (const f of files) {
    const size = Number(f.size), len = Number(f.length), height = Number(f.height);
    if (!/\.mp4$/i.test(f.name) || !size || !(len > 30) || !height) continue;
    duration = Math.max(duration, len);
    const kbps = Math.round((size * 8) / len / 1000);
    const best = byHeight.get(height);
    if (!best || kbps < best.kbps) byHeight.set(height, { height, kbps, bytes: size, ref: f.name });
  }
  if (!byHeight.size) return fail(404, "That item has no MP4 video we can stream.");
  const text = (v: unknown) => String(Array.isArray(v) ? v[0] : v ?? "");
  return Response.json({
    item, title: text(d.metadata?.title) || item, year: Number(text(d.metadata?.year ?? d.metadata?.date).slice(0, 4)) || null,
    synopsis: text(d.metadata?.description).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500),
    license: text(d.metadata?.licenseurl), duration,
    renditions: [...byHeight.values()].sort((a, b) => a.height - b.height),
  });
});
