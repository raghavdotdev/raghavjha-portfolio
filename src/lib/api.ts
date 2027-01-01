import "server-only";
import { currentUser } from "./supabase/server";
import type { SourceRow } from "./providers";

export const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function requireUser() {
  const { db, user } = await currentUser();
  if (!user) throw fail(401, "Please sign in again.");
  return { db, user };
}
export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);

/** Row level security returns nothing for films outside your rooms, so "missing" and "not yours" look the same. */
/** Revocation in the metadata registry also blocks new web playback requests.
 * The worker independently checks its local grant on every request. */
export async function requirePublishedEdition(db: Awaited<ReturnType<typeof currentUser>>["db"], source: SourceRow) {
  if (source.provider !== "reviewed_torrent" || !source.ref.startsWith("licensed-")) return;
  const { data, error } = await db.from("licensed_stream_editions").select("id").eq("id", source.ref).eq("active", true).maybeSingle();
  if (error) throw fail(503, "Licensed edition status unavailable.");
  if (!data) throw fail(404, "This licensed edition is no longer available.");
}

export async function requireSource(id: string, playback = false) {
  const { db, user } = await requireUser();
  if (!isUuid(id)) throw fail(404, "Film not found.");
  const { data } = await db.from("media_sources").select("*").eq("id", id).maybeSingle();
  if (!data) throw fail(404, "Film not found.");
  const source = data as SourceRow;
  if (playback) await requirePublishedEdition(db, source);
  return { db, user, source };
}

/** Lets handlers `throw fail(...)`. */
export function handler<A extends unknown[]>(fn: (...a: A) => Promise<Response>) {
  return async (...a: A) => {
    try { return await fn(...a); }
    catch (e) {
      if (e instanceof Response) return e;
      console.error(e);
      return fail(500, "Something went wrong on our side. Try again in a moment.");
    }
  };
}

