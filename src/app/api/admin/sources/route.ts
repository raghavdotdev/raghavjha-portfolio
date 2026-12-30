import { z } from "zod";
import { fail, handler, requireUser } from "@/lib/api";
import { hasTmdb } from "@/lib/env";
import { mediaUrlProblem } from "@/lib/media-registry";
import * as tmdb from "@/lib/tmdb";

const link = z.string().refine((u) => !mediaUrlProblem(u));
const Body = z.object({
  room: z.uuid(), tmdb: z.number().int().positive(), license: z.string().trim().min(1).max(200), rights: z.literal(true),
  duration: z.number().positive().max(86400),
  video: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("hls"), url: link, renditions: z.array(z.object({ height: z.number().int().positive(), kbps: z.number().positive() })).max(12) }),
    z.object({ kind: z.literal("mp4"), renditions: z.array(z.object({ height: z.number().int().positive(), kbps: z.number().positive(), bytes: z.number().positive().optional(), ref: link })).min(1).max(5) }),
  ]),
});

/** Links a video to a TMDB film. The database checks again that the caller is an administrator. */
export const POST = handler(async (req: Request) => {
  const { db } = await requireUser();
  if ((await db.rpc("am_i_admin")).data !== true) return fail(403, "Only an administrator can manage sources.");
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return fail(400, "Something in that form is missing or not valid.");
  if (!hasTmdb()) return fail(503, "Movie search is not set up on this server, so films cannot be looked up.");
  let film;
  try { film = await tmdb.detail("movie", b.data.tmdb); }
  catch (e) { return e instanceof tmdb.TmdbError && e.status === 404 ? fail(404, "TMDB has no film with that ID.") : fail(502, "TMDB is not answering right now."); }
  const v = b.data.video;
  const sizes = [...v.renditions].sort((x, y) => x.height - y.height);
  const { data, error } = await db.rpc("save_managed_source", {
    p_room: b.data.room, p_tmdb: film.tmdb_id, p_title: film.title.slice(0, 200), p_year: film.year, p_synopsis: film.overview,
    p_still: film.backdrop && `https://image.tmdb.org/t/p/w780${film.backdrop}`, p_kind: v.kind,
    p_ref: v.kind === "hls" ? v.url : v.renditions.reduce((x, y) => (y.height > x.height ? y : x)).ref,
    p_renditions: sizes, p_duration: b.data.duration, p_license: b.data.license,
  });
  if (error) { console.error(error); return fail(400, "That could not be saved to your room."); }
  return Response.json({ id: data });
});
