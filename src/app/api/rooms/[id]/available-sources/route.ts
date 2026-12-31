import { fail, handler, isUuid, requireUser } from "@/lib/api";
import { availableSources, parseMediaIdentifier, parseEpisodeIdentifier, type AvailabilityRow } from "@/lib/media-identifiers";

/** Only metadata for already registered, ready, rights-confirmed sources. */
export const GET = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { db } = await requireUser();
  const { id: roomId } = await params;
  if (!isUuid(roomId)) return fail(404, "Room not found.");
  const q = new URL(req.url).searchParams;
  const episodeQuery = q.has("season") || q.has("episode") || q.get("type") === "episode";
  const media = episodeQuery ? (q.get("type") === "tv" || q.get("type") === "episode" ? parseEpisodeIdentifier(q.get("tmdb"), q.get("season"), q.get("episode")) : null) : parseMediaIdentifier(q.get("type"), q.get("tmdb"));
  if (!media) return fail(400, "A valid TMDB movie, TV or episode identifier is required.");
  // The signed-in user's existing room RLS policy verifies membership.
  const { data: room, error: roomError } = await db.from("rooms").select("id").eq("id", roomId).maybeSingle();
  if (roomError) return fail(500, "Could not check room access.");
  if (!room) return fail(404, "Room not found.");
  let lookup = db.from("media_sources")
    .select("id,room_id,tmdb_id,media_type,title,status,provider,kind,renditions,duration_s,rights_confirmed,season_number,episode_number")
    .eq("tmdb_id", media.type === "episode" ? media.seriesId : media.id).eq("media_type", media.type === "episode" ? "tv" : media.type)
    .eq("status", "ready").eq("rights_confirmed", true)
    .or(`room_id.is.null,room_id.eq.${roomId}`)
    .order("id").limit(100);
  lookup = media.type === "episode" ? lookup.eq("season_number", media.season).eq("episode_number", media.episode) : lookup.is("season_number", null).is("episode_number", null);
  const { data, error } = await lookup;
  if (error) return fail(500, "Could not look up available media.");
  const sources = availableSources((data ?? []) as AvailabilityRow[], media, roomId);
  return Response.json({ media, available: sources.length > 0, sources }, {
    headers: { "Cache-Control": "private, no-store" },
  });
});

