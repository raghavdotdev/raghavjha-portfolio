import { z } from "zod";
import { fail, handler, requirePublishedEdition, requireUser } from "@/lib/api";
import { addonAuthorization } from "@/lib/addon-authorization-policy";
import { lookupApprovedStreams } from "@/lib/approved-addon-client";
import { prepareAddonPlayback } from "@/lib/addon-playback";
import { PlaybackIssue } from "@/lib/playback-issue";
import type { SourceRow } from "@/lib/providers";

const body = z.object({room:z.uuid(),addon:z.string().regex(/^[a-z0-9-]{1,60}$/),source:z.uuid(),action:z.enum(["preview","prepare"]).default("preview")});

/** Preview or explicitly prepare an existing authorized source. A prepare action
 * rechecks registration and the provider response, then may warm a reviewed session.
 * No source is created and no external URL or torrent descriptor is passed to the worker. */
export const POST = handler(async (req: Request) => {
  const {db}=await requireUser();
  if ((await db.rpc("am_i_admin")).data!==true) return fail(403,"Only administrators can test add-ons.");
  const parsed=body.safeParse(await req.json().catch(()=>null));
  if (!parsed.success) return fail(400,"Choose a room, registered add-on and source.");
  const {room,addon,source,action}=parsed.data;
  const config=await addonAuthorization.providerForId(addon);
  if (!config) return fail(404,"Add-on not found.");
  if (config.builtIn) {
    // The fixed provider is available without a registration row. Room RLS still applies.
    const {data:accessibleRoom,error:roomError}=await db.from("rooms").select("id").eq("id",room).maybeSingle();
    if (roomError) return fail(503,"Could not check room access.");
    if (!accessibleRoom) return fail(404,"Room not found.");
  } else {
    // Existing room_addons RLS requires administrator and room membership.
    const {data:registered,error:registrationError}=await db.from("room_addons").select("addon_id").eq("room_id",room).eq("addon_id",addon).maybeSingle();
    if (registrationError) return fail(503,"Could not check add-on registration.");
    if (!registered) return fail(404,"Add-on not registered in this room.");
  }
  const {data:row,error}=await db.from("media_sources").select("*").eq("id",source).maybeSingle();
  if (error) return fail(503,"Could not look up source.");
  if (!row || (row.room_id!==null && row.room_id!==room) || row.rights_confirmed!==true || row.status!=="ready") return fail(404,"Source not available in this room.");
  if (row.provider === "reviewed_torrent" && row.ref.startsWith("licensed-")) await requirePublishedEdition(db, row as SourceRow);
  try {
    const approved=await addonAuthorization.source(row as SourceRow);
    if (!approved) return fail(400,"Choose an authorized direct-video movie/episode or reviewed torrent source with a catalogue identity.");
    const streams=await lookupApprovedStreams(config,approved.identity,approved.approval);
    if(action==="prepare"){
      const prepared=await prepareAddonPlayback(row as SourceRow,streams);
      return Response.json({sourceId:source,prepared},{headers:{"Cache-Control":"private, no-store"}});
    }
    return Response.json({sourceId:source,matches:streams.map(s=>({kind:s.kind,format:s.kind==="direct"?s.format:undefined,metadata:s.metadata}))},
      {headers:{"Cache-Control":"private, no-store"}});
  } catch(error) {
    if(error instanceof PlaybackIssue) return Response.json({error:error.message,code:error.code},{status:error.status,headers:{"Cache-Control":"no-store"}});
    return Response.json({error:"The registered add-on or catalogue metadata could not be checked. Try again or select another source.",code:"provider_unavailable"},{status:502,headers:{"Cache-Control":"no-store"}});
  }
});
