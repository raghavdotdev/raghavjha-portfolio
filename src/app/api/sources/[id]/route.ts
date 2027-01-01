import { fail, handler, requireSource } from "@/lib/api";
import { hasStorage } from "@/lib/env";
import { resolve } from "@/lib/providers";
import { PlaybackIssue } from "@/lib/playback-issue";
import { removePrefix } from "@/lib/storage";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_: Request, { params }: Ctx) => {
  const { source } = await requireSource((await params).id, true);
  try { return Response.json(await resolve(source), { headers: { "Cache-Control": "private, no-store" } }); }
  catch (e) { return e instanceof PlaybackIssue ? Response.json({error:e.message,code:e.code},{status:e.status,headers:{"Cache-Control":"no-store"}}) : fail(409, (e as Error).message); }
});

export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const { db, source } = await requireSource((await params).id);
  if (!source.room_id) return fail(403, "Library films cannot be removed.");
  const { data, error } = await db.from("media_sources").delete().eq("id", source.id).select("id");
  if (error) return fail(400, error.message);
  if (!data.length) return fail(403, "Only an administrator can remove this film.");
  if (source.provider === "storage" && hasStorage()) await removePrefix(`rooms/${source.room_id}/${source.id}/`);
  return Response.json({ ok: true });
});

