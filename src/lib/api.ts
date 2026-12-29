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
export async function requireSource(id: string) {
  const { db, user } = await requireUser();
  if (!isUuid(id)) throw fail(404, "Film not found.");
  const { data } = await db.from("media_sources").select("*").eq("id", id).maybeSingle();
  if (!data) throw fail(404, "Film not found.");
  return { db, user, source: data as SourceRow };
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
