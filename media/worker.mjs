#!/usr/bin/env node
// Picks up films people upload, converts them to adaptive HLS, and marks them ready.
// Run it anywhere with FFmpeg: your laptop, a home server, or a small VM. Never on Vercel.
//
//   node --env-file=.env.local media/worker.mjs          keep running
//   node --env-file=.env.local media/worker.mjs --once   do what is queued, then stop
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { transcode } from "./transcode.mjs";

const need = (k) => process.env[k] || (console.error(`Missing ${k}. See .env.example.`), process.exit(1));
const db = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } });
const s3 = new S3Client({
  endpoint: need("S3_ENDPOINT"), region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: need("S3_ACCESS_KEY_ID"), secretAccessKey: need("S3_SECRET_ACCESS_KEY") },
  requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
});
const Bucket = process.env.S3_BUCKET || "media";
const TYPES = { ".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t", ".vtt": "text/vtt" };
const once = process.argv.includes("--once");
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

async function upload(file, Key) {
  const { size } = await stat(file);
  for (let i = 0; ; i++) {
    try {
      await s3.send(new PutObjectCommand({ Bucket, Key, Body: createReadStream(file), ContentLength: size, ContentType: TYPES[path.extname(file)] ?? "application/octet-stream", CacheControl: "private, max-age=86400" }));
      return;
    } catch (e) { if (i >= 3) throw e; await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); }
  }
}

async function handle(job) {
  const dir = await mkdtemp(path.join(tmpdir(), "afterhours-"));
  try {
    console.log(`[${job.source_id}] downloading`);
    const input = path.join(dir, "input" + path.extname(job.input_key));
    await pipeline((await s3.send(new GetObjectCommand({ Bucket, Key: job.input_key }))).Body, createWriteStream(input));
    const out = path.join(dir, "hls");
    let last = 0;
    const r = await transcode(input, out, { onProgress: (p) => {
      if (Date.now() - last < 5000) return;
      last = Date.now();
      console.log(`[${job.source_id}] converting ${Math.round(p * 100)}%`);
      void db.from("transcode_jobs").update({ progress: p }).eq("id", job.id).then(() => {});
    } });
    const prefix = path.posix.dirname(job.input_key) + "/hls";
    const files = await readdir(out);
    let i = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { while (i < files.length) { const f = files[i++]; await upload(path.join(out, f), `${prefix}/${f}`); } }));

    for (const s of r.subtitles) {
      const vtt = await readFile(s.file, "utf8");
      if (vtt.length < 600_000) must(await db.from("subtitle_tracks").insert({ source_id: job.source_id, room_id: job.room_id, label: s.label.slice(0, 60), lang: s.lang.slice(0, 12), vtt }));
    }
    must(await db.from("media_sources").update({ status: "ready", kind: "hls", ref: `${prefix}/master.m3u8`, duration_s: r.duration, renditions: r.renditions, error: null }).eq("id", job.source_id));
    must(await db.from("transcode_jobs").update({ status: "done", progress: 1 }).eq("id", job.id));
    await s3.send(new DeleteObjectCommand({ Bucket, Key: job.input_key }));   // the original is no longer needed
    console.log(`[${job.source_id}] ready`);
  } catch (e) {
    console.error(`[${job.source_id}] failed (attempt ${job.attempts}):`, e.message);
    const final = job.attempts >= 3;
    await db.from("transcode_jobs").update({ status: final ? "failed" : "queued", error: String(e.message).slice(0, 500) }).eq("id", job.id);
    if (final) await db.from("media_sources").update({ status: "failed", error: "The file could not be converted." }).eq("id", job.source_id);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

console.log(once ? "Converting what is queued." : "Waiting for uploads.");
for (;;) {
  const { data, error } = await db.rpc("claim_transcode_job");
  if (error) console.error("Cannot reach Supabase:", error.message);
  if (data?.length) { await handle(data[0]); continue; }
  if (once) break;
  await new Promise((r) => setTimeout(r, 15_000));
}
