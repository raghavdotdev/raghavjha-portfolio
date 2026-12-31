import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RoomProvider, type RoomData } from "@/components/room-provider";
import { Shell } from "@/components/shell";
import { currentUser } from "@/lib/supabase/server";
import { isUuid } from "@/lib/api";
import { hasStorage, hasTmdb, streamProviders, reviewedStreamConfig } from "@/lib/env";
import type { Profile } from "@/lib/types";

export const metadata: Metadata = { title: "Tonight" };

export default async function Layout({ params, children }: LayoutProps<"/room/[id]">) {
  const { id } = await params;
  const { db, user } = await currentUser();
  if (!user) redirect("/signin");
  if (!isUuid(id)) redirect("/");
  // Row level security: a stranger gets null here and is sent home.
  const { data: room } = await db.from("rooms").select("*").eq("id", id).maybeSingle();
  if (!room) redirect("/");
  const [members, sources, watchlist, history, nights, messages, playback, admin] = await Promise.all([
    db.from("room_members").select("profiles(*)").eq("room_id", id),
    db.from("media_sources").select("*").or(`room_id.is.null,room_id.eq.${id}`).order("created_at"),
    db.from("watchlist").select("*").eq("room_id", id).order("created_at", { ascending: false }),
    db.from("watch_history").select("*").eq("room_id", id).order("last_watched_at", { ascending: false }).limit(50),
    db.from("movie_nights").select("*").eq("room_id", id).order("starts_at"),
    db.from("messages").select("*").eq("room_id", id).order("created_at", { ascending: false }).limit(40),
    db.from("playback_state").select("*").eq("room_id", id).single(),
    db.rpc("am_i_admin"),
  ]);
  const initial = {
    room, members: (members.data as unknown as { profiles: Profile }[]).map((m) => m.profiles), sources: sources.data ?? [],
    watchlist: watchlist.data ?? [], history: history.data ?? [], nights: nights.data ?? [],
    messages: (messages.data ?? []).reverse(), playback: playback.data,
  } as RoomData;
  const features = { admin: admin.data === true, tmdb: hasTmdb(), storage: hasStorage(), progressive: !!reviewedStreamConfig(), providers: streamProviders().map((p) => ({ id: p.id, name: p.name, kind: p.kind })) };
  return (
    <RoomProvider key={id} initial={initial} meId={user.id} guest={user.guest} email={user.email}>
      <Shell features={features}>{children}</Shell>
    </RoomProvider>
  );
}

