import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lstat } from "node:fs/promises";
import path from "node:path";

/** Keep privileged application credentials out of the torrent client's environment. */
export async function downloadInChild(source, dir, options) {
  const script = fileURLToPath(new URL("./download-cli.mjs", import.meta.url));
  const env = Object.fromEntries(["PATH", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const child = spawn(process.execPath, [script], { env, stdio: ["pipe", "pipe", "inherit"] });
  let stdout = "";
  const interrupt = () => child.kill("SIGTERM");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const timer = setTimeout(interrupt, options.timeoutMs + 30_000);
  try {
    const completed = new Promise((resolve, reject) => {
      child.on("error", reject);
      child.stdout.on("data", (data) => {
        stdout += data;
        if (stdout.length > 4096) { interrupt(); reject(new Error("Unexpected torrent worker output.")); }
      });
      child.stdin.on("error", reject);
      child.on("close", (code) => code === 0 ? resolve() : reject(new Error("Torrent worker failed. See its output above.")));
    });
    child.stdin.end(JSON.stringify({ source, dir, options }));
    await completed;
    const file = JSON.parse(stdout).file;
    if (typeof file !== "string" || path.dirname(path.resolve(file)) !== path.resolve(dir)
      || !/^video\.[a-z0-9]+$/.test(path.basename(file))) throw new Error("Invalid downloaded video path.");
    const info = await lstat(file);
    if (!info.isFile() || info.size <= 0 || info.size > options.limit) throw new Error("Invalid downloaded video size.");
    return file;
  } finally {
    clearTimeout(timer);
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    if (child.exitCode === null && child.signalCode === null) interrupt();
  }
}
