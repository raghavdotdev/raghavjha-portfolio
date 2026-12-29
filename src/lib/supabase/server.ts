import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** Always acts as the signed-in person, so row level security applies to every query. */
export async function serverSupabase() {
  const store = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (all) => {
        try { all.forEach(({ name, value, options }) => store.set(name, value, options)); }
        catch { /* Server Components cannot set cookies; the proxy refreshes them instead. */ }
      },
    },
  });
}

export async function currentUser() {
  const db = await serverSupabase();
  const { data } = await db.auth.getClaims();
  const c = data?.claims;
  return { db, user: c ? { id: c.sub as string, guest: Boolean(c.is_anonymous), email: (c.email as string) || null } : null };
}
