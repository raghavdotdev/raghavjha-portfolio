#!/usr/bin/env node
// Turns one authorized video file into an adaptive HLS set that starts at 240p.
//
//   node media/transcode.mjs input.mkv out/dir
//
// The ladder is deliberately lean: at 360p a two-hour film is roughly 400 MB.
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LADDER = [
  { height: 240, width: 426, kbps: 190 },
  { height: 360, width: 640, kbps: 380 },
  { height: 480, width: 854, kbps: 750 },
  { height: 720, width: 1280, kbps: 1600 },
  { height: 1080, width: 1920, kbps: 3200 },
];
const AUDIO_KBPS = 64;
const SEGMENT_S = 6;
const TEXT_SUBS = new Set(["subrip", "ass", "ssa", "webvtt", "mov_text", "text"]);

function run(cmd, args, onLine) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; onLine?.(String(d)); });
    p.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    p.on("error", reject);
    p.on("close", (code) => code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.trim()}`)));
  });
}

export async function probe(input) {
  const j = JSON.parse(await run("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-print_format", "json", "-show_streams", "-show_format", input]));
  const video = j.streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  if (!video) throw new Error("This file has no video track.");
  return {
    duration: Number(j.format.duration),
    width: video.width, height: video.height, videoIndex: video.index,
    audio: j.streams.filter((s) => s.codec_type === "audio"),
    subs: j.streams.filter((s) => s.codec_type === "subtitle" && TEXT_SUBS.has(s.codec_name)),
  };
}

const safe = (s, fallback) => (s || fallback).replace(/[^\p{L}\p{N}]+/gu, "_").slice(0, 40) || fallback;

export async function transcode(input, outDir, { onProgress, preset = "veryfast", maxHeight = 1080 } = {}) {
  const info = await probe(input);
  await mkdir(outDir, { recursive: true });
  // Compare on both axes so widescreen films (1920x800) still count as 1080p. Never upscale.
  const effective = Math.max(info.height, Math.round((info.width * 9) / 16));
  let rungs = LADDER.filter((r) => r.height <= Math.min(effective * 1.05, maxHeight));
  if (!rungs.length) rungs = [LADDER[0]];

  const split = `[0:${info.videoIndex}]format=yuv420p,split=${rungs.length}${rungs.map((_, i) => `[s${i}]`).join("")}`;
  const scale = rungs.map((r, i) =>
    `[s${i}]scale=w=${r.width}:h=${r.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[v${i}]`);
  const args = ["-y", "-v", "error", "-progress", "pipe:1", "-protocol_whitelist", "file,pipe", "-i", input, "-filter_complex", [split, ...scale].join(";")];
  rungs.forEach((r, i) => args.push("-map", `[v${i}]`, `-b:v:${i}`, `${r.kbps}k`,
    `-maxrate:v:${i}`, `${Math.round(r.kbps * 1.2)}k`, `-bufsize:v:${i}`, `${r.kbps * 2}k`));
  info.audio.forEach((a) => args.push("-map", `0:${a.index}`));
  args.push("-c:v", "libx264", "-preset", preset, "-profile:v", "main", "-sc_threshold", "0",
    "-force_key_frames", `expr:gte(t,n_forced*${SEGMENT_S})`,
    "-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`, "-ac", "2", "-ar", "48000");
  // Audio lives in its own group, so switching quality never downloads sound twice.
  const names = new Set();
  const titles = [];
  const map = [
    ...rungs.map((r, i) => `v:${i}${info.audio.length ? ",agroup:sound" : ""},name:${r.height}p`),
    ...info.audio.map((a, i) => {
      const lang = safe(a.tags?.language, "und");
      let name = safe(a.tags?.title, lang === "und" ? `Track_${i + 1}` : lang);
      if (names.has(name)) name += `_${i + 1}`;
      names.add(name);
      titles.push((a.tags?.title || a.tags?.language || `Track ${i + 1}`).replace(/["\r\n]/g, ""));
      return `a:${i},agroup:sound,name:${name},language:${lang}${i === 0 ? ",default:yes" : ""}`;
    }),
  ].join(" ");
  args.push("-f", "hls", "-hls_time", String(SEGMENT_S), "-hls_playlist_type", "vod",
    "-hls_flags", "independent_segments", "-hls_segment_filename", path.join(outDir, "%v_%04d.ts"),
    "-master_pl_name", "master.m3u8", "-var_stream_map", map, path.join(outDir, "%v.m3u8"));

  await run("ffmpeg", args, (chunk) => {
    const m = [...chunk.matchAll(/out_time_us=(\d+)/g)].pop();
    if (m && info.duration) onProgress?.(Math.min(0.99, Number(m[1]) / 1e6 / info.duration));
  });

  // ffmpeg calls every track "audio_N"; put the real names back so the player menu makes sense.
  const masterPath = path.join(outDir, "master.m3u8");
  let n = 0;
  await writeFile(masterPath, (await readFile(masterPath, "utf8"))
    .replace(/(#EXT-X-MEDIA:TYPE=AUDIO[^\n]*NAME=)"[^"]*"/g, (_, head) => `${head}"${titles[n++]}"`));

  const subtitles = [];
  for (const [i, s] of info.subs.entries()) {
    const file = path.join(outDir, `sub_${i}.vtt`);
    try {
      await run("ffmpeg", ["-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", input, "-map", `0:${s.index}`, "-c:s", "webvtt", file]);
      subtitles.push({ lang: s.tags?.language ?? "und", label: s.tags?.title ?? s.tags?.language ?? `Subtitles ${i + 1}`, file });
    } catch { /* one broken subtitle track should not sink the film */ }
  }
  const renditions = rungs.map((r) => ({ height: r.height, kbps: r.kbps + (info.audio.length ? AUDIO_KBPS : 0) }));
  onProgress?.(1);
  return { duration: info.duration, renditions, subtitles, master: "master.m3u8" };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, out] = process.argv.slice(2);
  if (!input || !out) { console.error("Usage: node media/transcode.mjs <input> <output-dir>"); process.exit(1); }
  const r = await transcode(input, out, { onProgress: (p) => process.stdout.write(`\r${Math.round(p * 100)}%  `) });
  await writeFile(path.join(out, "afterhours.json"), JSON.stringify(r, null, 2));
  console.log("\n" + (await readFile(path.join(out, "master.m3u8"), "utf8")));
}
