import { z } from "zod";
import { fail, handler, isUuid, requireUser } from "@/lib/api";
import { addonManifestLink } from "@/lib/addon-config";
import { addonAuthorization } from "@/lib/addon-authorization-policy";
import { verifyApprovedAddon } from "@/lib/approved-addon-client";

const noStore = { "Cache-Control": "private, no-store" };
async function requireAdminRoom(room: string) {
  const { db } = await requireUser();
  if ((await db.rpc("am_i_admin")).data !== true) throw fail(403, "Only administrators can manage add-ons.");
  if (!isUuid(room)) throw fail(404, "Room not found.");
  const { data, error } = await db.from("rooms").select("id").eq("id", room).maybeSingle();
  if (error) throw fail(500, "Could not check room access.");
  if (!data) throw fail(404, "Room not found.");
  return db;
}

export const GET = handler(async (req: Request) => {
  const room = new URL(req.url).searchParams.get("room") ?? "";
  const db = await requireAdminRoom(room);
  const { data, error } = await db.from("room_addons").select("addon_id").eq("room_id", room).order("created_at");
  if (error) return fail(503, "Add-on storage is not ready.");
  const approved = await addonAuthorization.providers();
  const builtIn = approved.filter(a => a.builtIn).map(a => ({id:a.id,name:a.name,active:true,builtIn:true}));
  const saved = (data ?? []).filter(r => !builtIn.some(a=>a.id===r.addon_id)).map(r => ({
    id: r.addon_id, name: approved.find(a => a.id === r.addon_id)?.name ?? r.addon_id,
    active: approved.some(a => a.id === r.addon_id),
  }));
  return Response.json({ configured: approved.length, addons: [...builtIn,...saved] }, { headers: noStore });
});

export const POST = handler(async (req: Request) => {
  const fields = { room: z.uuid(), link: z.string().max(2000) };
  const body = z.union([
    z.object({ ...fields, action: z.literal("check") }),
    z.object({ ...fields, action: z.literal("register").optional(), rights: z.literal(true) }),
  ]).safeParse(await req.json().catch(() => null));
  if (!body.success) return fail(400, "A valid room and link are required; saving also requires permission confirmation.");
  const db = await requireAdminRoom(body.data.room);
  if (!addonManifestLink(body.data.link)) return fail(400, "Enter a valid HTTPS or Stremio manifest link.");
  const addon = await addonAuthorization.providerForLink(body.data.link);
  if (!addon) return fail(400, "This add-on has not been approved by the server operator.");
  // Importantly, only the trusted config record (never body.data.link) is fetched.
  try { await verifyApprovedAddon(addon); }
  catch { return fail(502, "The approved add-on could not be verified."); }
  if (body.data.action === "check") return Response.json({ verified: true, id: addon.id, name: addon.name }, { headers: noStore });
  if (addon.builtIn) return Response.json({ id: addon.id, name: addon.name }, { headers: noStore });
  const { error } = await db.from("room_addons").upsert({ room_id: body.data.room, addon_id: addon.id }, { onConflict: "room_id,addon_id", ignoreDuplicates: true });
  if (error) return fail(503, "Could not save the add-on.");
  return Response.json({ id: addon.id, name: addon.name }, { headers: noStore });
});

export const DELETE = handler(async (req: Request) => {
  const q = new URL(req.url).searchParams;
  const room = q.get("room") ?? "", id = q.get("id") ?? "";
  const db = await requireAdminRoom(room);
  if (!/^[a-z0-9-]{1,60}$/.test(id)) return fail(400, "Invalid add-on.");
  if ((await addonAuthorization.providerForId(id))?.builtIn) return fail(400, "The built-in provider cannot be removed from a room.");
  const { error } = await db.from("room_addons").delete().eq("room_id", room).eq("addon_id", id);
  if (error) return fail(503, "Could not remove the add-on.");
  return Response.json({ ok: true }, { headers: noStore });
});

