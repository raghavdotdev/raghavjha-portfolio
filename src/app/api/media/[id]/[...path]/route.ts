import path from "node:path";
import { fail, handler, requireSource } from "@/lib/api";
import { readText, signGet } from "@/lib/storage";

/**
 * Serves HLS playlists for private films, with every segment link signed on the way out.
 * Only the small text playlists pass through here; video goes straight from storage to the viewer.
 */
export const GET = handler(async (_: Request, { params }: { params: Promise<{ id: string; path: string[] }> }) => {
  const { id, path: parts } = await params;
  const { source } = await requireSource(id);
  const file = parts.join("/");
  if (source.provider !== "storage" || source.kind !== "hls" || !/^[\p{L}\p{N}_.-]+\.m3u8$/u.test(file)) return fail(404, "Not found.");
  const dir = path.posix.dirname(source.ref);
  let text: string;
  try { text = await readText(`${dir}/${file}`); } catch { return fail(404, "This film's files are missing from storage."); }

  const sign = async (uri: string) => (/\.m3u8$/.test(uri) ? uri : signGet(`${dir}/${path.posix.basename(uri)}`));
  const lines = await Promise.all(text.split("\n").map(async (line) => {
    if (line && !line.startsWith("#")) return sign(line.trim());
    const m = line.match(/URI="([^"]+)"/);
    return m ? line.replace(m[1], await sign(m[1])) : line;
  }));
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "private, max-age=1800" },
  });
});
