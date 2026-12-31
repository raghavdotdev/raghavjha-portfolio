// Private child process for torrent network activity. Its parent does not pass storage or database credentials.
import { downloadTorrent, torrentInput } from "./download.mjs";

try {
  let raw = "";
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 32_000) throw new Error("Oversized import request.");
  }
  const { source, dir, options } = JSON.parse(raw);
  const input = await torrentInput(source);
  const file = await downloadTorrent(input, dir, {
    requested: options.requested, limit: options.limit, timeoutMs: options.timeoutMs, localPeer: options.localPeer,
    onProgress: (p) => console.error(`Download ${Math.floor(p * 100)}%`),
  });
  process.stdout.write(JSON.stringify({ file }));
} catch (e) {
  console.error(String(e?.message ?? "Torrent download failed.").replace(/magnet:\?[^\s]+/gi, "[magnet omitted]").replace(/https?:\/\/[^\s]+/gi, "[URL omitted]"));
  process.exitCode = 1;
}
