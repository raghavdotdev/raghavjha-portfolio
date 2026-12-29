import { fail, handler, requireSource } from "@/lib/api";
import { archiveUrl } from "@/lib/providers";
import { readText } from "@/lib/storage";
import { toVtt } from "@/lib/subtitles";

/** Browsers need WebVTT from the same origin. Only fetches from archive.org or our own storage. */
export const GET = handler(async (_: Request, { params }: { params: Promise<{ id: string; n: string }> }) => {
  const { id, n } = await params;
  const { source } = await requireSource(id);
  const track = source.subtitles[Number(n)];
  if (!track) return fail(404, "Subtitle not found.");
  let text: string;
  if (source.provider === "archive") {
    const r = await fetch(archiveUrl(source.ref, track.ref), { signal: AbortSignal.timeout(20_000), next: { revalidate: 86400 } });
    if (!r.ok) return fail(502, "The Internet Archive did not send the subtitles.");
    text = await r.text();
  } else if (source.provider === "storage" && track.ref.startsWith(`rooms/${source.room_id}/`) && !track.ref.includes("..")) {
    text = await readText(track.ref);
  } else return fail(404, "Subtitle not found.");
  return new Response(toVtt(text), { headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, max-age=86400" } });
});
