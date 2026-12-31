#!/usr/bin/env node
import { parseArgs, promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { torrentInput, MAX_BYTES } from "./input.mjs";
import { downloadInChild } from "./download-process.mjs";
import { formatCatalog, resolveCatalog } from "./catalog.mjs";

const usage = `Import a video you have permission to obtain, share and upload to peers.
Usage:
  node --env-file=.env.worker media/torrent/import.mjs \\
    --room ROOM_UUID --title "Film title" --license "Rights/permission" \\
    --torrent /path/to/authorized.torrent --confirm-rights
  Use --magnet instead of --torrent for an authorized magnet.
  node media/torrent/import.mjs --list-catalog
  node media/torrent/import.mjs --find "Sintel"
  node --env-file=.env.worker media/torrent/import.mjs --room ROOM_UUID --catalog sintel --confirm-rights
Optional: --file EXACT_VIDEO_NAME (required for ambiguous torrents), --tmdb MOVIE_ID,
          --max-mb 2000 (up to 5000), --timeout-min 45 (up to 180).
The existing conversion worker prepares HLS after the import.`;
const need = (k) => { if (!process.env[k]) throw new Error(`Missing ${k}. See docs/TORRENT_IMPORT.md.`); return process.env[k]; };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check = ({ error, data }) => { if (error) throw new Error(error.message); return data; };
const exec = promisify(execFile);

function positive(value, fallback, max) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error("Invalid numeric option.");
  return n;
}

async function ownerAdmin(db, roomId) {
  const room = check(await db.from("rooms").select("owner_id").eq("id", roomId).single());
  const { data, error } = await db.auth.admin.getUserById(room.owner_id);
  if (error || !data?.user?.email || !data.user.email_confirmed_at || data.user.is_anonymous) throw new Error("Room owner must be a confirmed user.");
  const admin = check(await db.from("admins").select("email").eq("email", data.user.email.toLowerCase()).maybeSingle());
  if (!admin) throw new Error("Room owner must be an Afterhours administrator. See the source manager setup.");
  return room.owner_id;
}

async function durationOf(file) {
  // No external resource protocols while inspecting a downloaded file.
  const { stdout } = await exec("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_streams", "-show_format", "-of", "json", file], { timeout: 60_000, maxBuffer: 2_000_000 });
  const info = JSON.parse(stdout);
  const duration = Number(info.format?.duration);
  if (!info.streams?.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic) || !Number.isFinite(duration) || duration <= 0 || duration > 86400) throw new Error("File is not a supported finite video.");
  return duration;
}

async function main() {
  const { values: args } = parseArgs({ options: {
    catalog: { type: "string" }, find: { type: "string" }, "list-catalog": { type: "boolean" },
    room: { type: "string" }, "request-id": { type: "string" }, title: { type: "string" }, license: { type: "string" },
    torrent: { type: "string" }, magnet: { type: "string" }, file: { type: "string" },
    tmdb: { type: "string" }, "max-mb": { type: "string" }, "timeout-min": { type: "string" },
    "confirm-rights": { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  if (args.help) { console.log(usage); return; }
  if (args["list-catalog"] || args.find !== undefined) {
    if (Object.keys(args).some((key) => !["list-catalog", "find"].includes(key))) throw new Error("Catalogue search does not accept import options.");
    console.log(formatCatalog(args.find)); return;
  }
  const o = resolveCatalog(args);
  if (!o["confirm-rights"] || !uuid.test(o.room ?? "") || !o.title?.trim() || o.title.length > 200 || !o.license?.trim() || o.license.length > 200) throw new Error(usage);
  const limit = positive(o["max-mb"], 2000, MAX_BYTES / 1e6) * 1e6;
  const timeoutMs = positive(o["timeout-min"], 45, 180) * 60_000;
  const tmdb = o.tmdb ? positive(o.tmdb, 0, 2147483647) : null;
  await torrentInput(o); // Validate the local descriptor/input before contacting storage.
  const db = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const s3 = new S3Client({ endpoint: need("S3_ENDPOINT"), region: process.env.S3_REGION || "auto", forcePathStyle: true,
    credentials: { accessKeyId: need("S3_ACCESS_KEY_ID"), secretAccessKey: need("S3_SECRET_ACCESS_KEY") },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
  const Bucket = process.env.S3_BUCKET || "media";
  const owner = await ownerAdmin(db, o.room);
  if (o["request-id"] !== undefined) {
    if (!uuid.test(o["request-id"]) || !o.catalog || o.tmdb || o["max-mb"] || o["timeout-min"]) throw new Error("Invalid catalogue request.");
    const request = check(await db.from("torrent_requests").select("room_id,catalog_id,status,requested_by").eq("id", o["request-id"]).single());
    if (request.room_id !== o.room || request.catalog_id !== o.catalog || request.status !== "importing" || request.requested_by !== owner) throw new Error("Catalogue request does not match this import.");
  }
  // Check the migration exists before starting a large transfer.
  const { error: preflight } = await db.rpc("check_torrent_import_room", { p_room: o.room });
  if (preflight) throw new Error("Torrent import database setup is missing or the room owner is not authorized. Apply the migration and retry.");
  const dir = await mkdtemp(path.join(tmpdir(), "afterhours-torrent-"));
  const id = o["request-id"] || randomUUID();
  let key;
  let queued = false;
  try {
    console.log("Downloading from peers on this computer; peer uploads may also occur.");
    const file = await downloadInChild({ magnet: o.magnet, torrent: o.torrent ? path.resolve(o.torrent) : undefined }, dir, { requested: o.file, limit, timeoutMs });
    const duration = await durationOf(file);
    const { size } = await stat(file);
    const ext = path.extname(file).slice(1);
    key = `rooms/${o.room.toLowerCase()}/${id}/original.${ext}`;
    console.log("Uploading the verified video to private storage.");
    await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: createReadStream(file), ContentLength: size, ContentType: "application/octet-stream" }));
    check(await db.rpc("queue_torrent_import", {
      p_id: id, p_room: o.room, p_title: o.title.trim(), p_license: o.license.trim(), p_ext: ext, p_duration: duration, p_tmdb: tmdb,
    }));
    queued = true;
    console.log(`Queued ${id}. Start the existing Afterhours conversion worker if it is not running.`);
  } catch (e) {
    if (key && !queued) {
      // A lost HTTP response might look like a failed transaction even after the job was queued.
      let verify;
      try { verify = await db.from("media_sources").select("id").eq("id", id).maybeSingle(); }
      catch { verify = { error: true }; }
      if (!verify.error && !verify.data) await s3.send(new DeleteObjectCommand({ Bucket, Key: key })).catch(() => console.error("Private input cleanup failed:", key));
      else console.error("Queue result uncertain; inspect the room and input key before cleaning up:", id, key);
    }
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true });
    s3.destroy();
  }
}

main().catch((e) => {
  // Avoid logging torrent URLs or service credentials returned by dependencies.
  console.error(String(e?.message ?? "Import failed.").replace(/magnet:\?[^\s]+/gi, "[magnet omitted]").replace(/https?:\/\/[^\s]+/gi, "[URL omitted]"));
  process.exitCode = 1;
});
