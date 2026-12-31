import { z } from "zod";
import { fail, handler, requireUser } from "@/lib/api";
import { hasTmdb } from "@/lib/env";
import * as tmdb from "@/lib/tmdb";

const type = z.enum(["movie", "tv"]).default("movie");
const page = z.coerce.number().int().min(1).max(500).default(1);
const id = z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(z.number().int().max(2147483647));
const season = z.string().regex(/^(0|[1-9][0-9]{0,3})$/).transform(Number);
const episode = z.string().regex(/^[1-9][0-9]{0,3}$/).transform(Number);
const ops = {
  season: { schema: z.object({ id, season }), run: (o: { id: number; season: number }) => tmdb.season(o.id, o.season) },
  episode: { schema: z.object({ id, season, episode }), run: (o: { id: number; season: number; episode: number }) => tmdb.episode(o.id, o.season, o.episode) },
  trending: { schema: z.object({}), run: () => tmdb.trending() },
  discover: {
    schema: z.object({
      type, page, cinema: z.enum(["all", "bollywood", "hollywood", "regional"]).default("all"),
      genre: z.string().regex(/^\d+$/).optional(), lang: z.string().regex(/^[a-z]{2}$/).optional(),
      sort: z.enum(["popular", "new", "rated"]).default("popular"),
    }), run: tmdb.discover,
  },
  search: { schema: z.object({ q: z.string().trim().min(1).max(100), page }), run: (o: { q: string; page: number }) => tmdb.search(o.q, o.page) },
  genres: { schema: z.object({ type }), run: (o: { type: "movie" | "tv" }) => tmdb.genres(o.type) },
  detail: { schema: z.object({ type, id: z.coerce.number().int().positive() }), run: (o: { type: "movie" | "tv"; id: number }) => tmdb.detail(o.type, o.id) },
} as const;

/** The TMDB token never reaches the browser, and only signed-in people can spend our quota. */
export const GET = handler(async (req: Request, { params }: { params: Promise<{ op: string }> }) => {
  await requireUser();
  const { op } = await params;
  if (!Object.hasOwn(ops, op)) return fail(404, "Not found.");
  if (!hasTmdb()) return fail(503, "tmdb_not_configured");
  const { schema, run } = ops[op as keyof typeof ops];
  const q = schema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return fail(400, "That search could not be understood.");
  try {
    const data = await (run as (o: unknown) => Promise<unknown>)(q.data);
    return Response.json(data, { headers: { "Cache-Control": "private, max-age=600" } });
  } catch (e) {
    if (e instanceof tmdb.TmdbError) return e.status === 404 ? fail(404, "TMDB does not have that title.") : fail(502, e.status === 401 ? "TMDB rejected the API token." : e.message);
    if ((e as Error).name === "TimeoutError" || e instanceof TypeError) return fail(502, "TMDB is not answering right now.");
    throw e;
  }
});

