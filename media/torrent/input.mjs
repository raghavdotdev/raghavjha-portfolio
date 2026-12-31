import { stat, readFile } from "node:fs/promises";

export const MAX_BYTES = 5_000_000_000;

export function cleanMagnet(raw) {
  const u = new URL(raw);
  if (u.protocol !== "magnet:" || raw.length > 8000) throw new Error("Provide a BitTorrent v1 magnet or a local .torrent file.");
  const hashes = u.searchParams.getAll("xt").filter((v) => /^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})$/i.test(v));
  if (hashes.length !== 1) throw new Error("A magnet must contain exactly one BitTorrent v1 infohash.");
  const q = ["xt=" + hashes[0]];
  // No HTTP exact-source URLs or web seeds are passed through.
  for (const tr of u.searchParams.getAll("tr").slice(0, 12)) {
    try {
      const t = new URL(tr);
      if (["udp:", "https:", "http:", "wss:"].includes(t.protocol) && !t.username && !t.password) q.push("tr=" + encodeURIComponent(tr));
    } catch { /* ignore a malformed tracker */ }
  }
  return "magnet:?" + q.join("&");
}

export async function torrentInput({ magnet, torrent }) {
  if (Boolean(magnet) === Boolean(torrent)) throw new Error("Specify exactly one --magnet or --torrent.");
  if (magnet) return cleanMagnet(magnet);
  if (!/\.torrent$/i.test(torrent)) throw new Error("The local descriptor must end in .torrent.");
  const s = await stat(torrent);
  if (!s.isFile() || s.size < 1 || s.size > 2_000_000) throw new Error("Invalid or oversized torrent descriptor.");
  return await readFile(torrent);
}

