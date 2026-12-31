import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fail, handler, isUuid, requireUser } from "@/lib/api";
import { hasStorage } from "@/lib/env";
import { signPut } from "@/lib/storage";

const Start = z.object({
  room: z.string().refine(isUuid), title: z.string().trim().min(1).max(200),
  filename: z.string().max(300), type: z.string().max(100), size: z.number().positive().max(5e9),
  rights: z.literal(true),
  media: z.discriminatedUnion("type", [
    z.object({type: z.literal("movie"), id:z.number().int().positive().max(2147483647)}),
    z.object({type: z.literal("tv"), id:z.number().int().positive().max(2147483647)}),
    z.object({type: z.literal("episode"), id:z.number().int().positive().max(2147483647), season:z.number().int().min(0).max(9999), episode:z.number().int().min(1).max(9999)}),
  ]).optional(),
});

/** Step 1: check membership (via RLS), record the film, return a one-hour upload link. */
export const POST = handler(async (req: Request) => {
  const { db, user } = await requireUser();
  if (!hasStorage()) return fail(503, "File storage is not set up yet. See docs/DEPLOYMENT.md.");
  const b = Start.safeParse(await req.json().catch(() => null));
  if (!b.success) return fail(400, "Please give the film a title and confirm you have permission to share it.");
  const type = b.data.type.startsWith("video/") ? b.data.type : "application/octet-stream";
  const id = randomUUID();
  const ext = b.data.filename.match(/\.([a-z0-9]{2,4})$/i)?.[1]?.toLowerCase() ?? "mp4";
  const key = `rooms/${b.data.room}/${id}/original.${ext}`;
  const { error } = await db.from("media_sources").insert({
    id, room_id: b.data.room, title: b.data.title, provider: "storage", kind: "mp4", ref: key,
    ...(b.data.media ? {tmdb_id:b.data.media.id, media_type:b.data.media.type === "episode" ? "tv" : b.data.media.type} : {}),
    ...(b.data.media?.type === "episode" ? {season_number:b.data.media.season, episode_number:b.data.media.episode} : {}),
    status: "uploading", uploaded_by: user.id, rights_confirmed: true, license: "Shared with permission",
  });
  if (error) return fail(403, "You are not a member of this room.");
  return Response.json({ id, url: await signPut(key, type), type });
});

const Finish = z.object({ id: z.string().refine(isUuid), convert: z.boolean(), duration: z.number().positive().nullable(), size: z.number().positive(), height: z.number().int().positive().nullable() });

/** Step 2: play the file as it is, or queue it for conversion into data-friendly qualities. */
export const PATCH = handler(async (req: Request) => {
  const { db } = await requireUser();
  const b = Finish.safeParse(await req.json().catch(() => null));
  if (!b.success) return fail(400, "Bad request.");
  const { data: s } = await db.from("media_sources").select("room_id, ref").eq("id", b.data.id).eq("status", "uploading").maybeSingle();
  if (!s) return fail(404, "Upload not found.");
  if (b.data.convert) {
    const { error } = await db.from("transcode_jobs").insert({ source_id: b.data.id, room_id: s.room_id, input_key: s.ref });
    if (error) return fail(400, error.message);
    await db.from("media_sources").update({ status: "processing", duration_s: b.data.duration }).eq("id", b.data.id);
  } else {
    const kbps = b.data.duration ? Math.round((b.data.size * 8) / b.data.duration / 1000) : 0;
    await db.from("media_sources").update({
      status: "ready", duration_s: b.data.duration,
      renditions: kbps ? [{ height: b.data.height ?? 720, kbps, bytes: b.data.size }] : [],
    }).eq("id", b.data.id);
  }
  return Response.json({ ok: true });
});

