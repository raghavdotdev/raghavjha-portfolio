import { redirect } from "next/navigation";
import { serverSupabase } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") ?? "/";
  const safe = /^\/(?![/\\])/.test(next) ? next : "/";
  if (code) {
    const { error } = await (await serverSupabase()).auth.exchangeCodeForSession(code);
    if (!error) redirect(safe);
  }
  redirect("/signin?error=link");
}
