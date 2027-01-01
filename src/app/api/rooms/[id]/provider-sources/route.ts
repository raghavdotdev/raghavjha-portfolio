import { z } from "zod";
import { fail, handler, isUuid, requireUser, requirePublishedEdition } from "@/lib/api";
import { addonAuthorization } from "@/lib/addon-authorization-policy";
import { activeRoomProviders, addonChoiceId, discoverTitleAddonChoices, eligibleForDiscovery, recheckAddonChoice, selectAddonMatch, type DiscoveryTarget } from "@/lib/addon-discovery";
import { prepareAddonPlayback } from "@/lib/addon-playback";
import { parseMediaIdentifier, parseEpisodeIdentifier, matchesIdentity, imdbIdentifier, type CatalogueIdentity } from "@/lib/media-identifiers";
import { addonVideoId, type AddonIdentity } from "@/lib/stremio-protocol";
import * as tmdb from "@/lib/tmdb";
import { PlaybackIssue } from "@/lib/playback-issue";
import type { SourceRow } from "@/lib/providers";
import { streamEdition } from "../../../../../../media/torrent/stream-editions.mjs";

type Ctx = { params: Promise<{ id: string }> };
type DB = Awaited<ReturnType<typeof requireUser>>["db"];
const noStore = { "Cache-Control": "private, no-store" };
const mediaFields = z.object({type:z.enum(["movie","episode"]), tmdb:z.string(), season:z.string().optional(), episode:z.string().optional()});
const selection = mediaFields.extend({
  addon:z.string().regex(/^[a-z0-9-]{1,60}$/), choiceId:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  sourceId:z.uuid().optional(), editionId:z.string().regex(/^licensed-[0-9a-f]{64}$/).optional(), rights:z.literal(true).optional(),
}).refine(v => Boolean(v.sourceId) !== Boolean(v.editionId));
type MediaFields = z.infer<typeof mediaFields>;
function identity(fields: MediaFields): CatalogueIdentity | null {
  return fields.type === "episode" ? parseEpisodeIdentifier(fields.tmdb,fields.season,fields.episode)
    : fields.season === undefined && fields.episode === undefined ? parseMediaIdentifier("movie",fields.tmdb) : null;
}
/** Derive the provider identity from the selected catalogue title, not a
 * submitted IMDb ID or a remote stream. All source grants must agree with it. */
async function providerIdentity(media: CatalogueIdentity): Promise<AddonIdentity|null> {
  const type = media.type === "movie" ? "movie" : "tv";
  const id = media.type === "episode" ? media.seriesId : media.id;
  const meta = await tmdb.detail(type,id);
  const imdbId = imdbIdentifier(meta.imdb_id);
  if (!imdbId || meta.tmdb_id !== id || meta.media_type !== type) return null;
  return media.type === "episode" ? {type:"series",imdbId,season:media.season,episode:media.episode} :
    {type:"movie",imdbId};
}
function sameProviderIdentity(target: DiscoveryTarget, expected: AddonIdentity|null) {
  return expected !== null && target.grant.identity.type === expected.type &&
    addonVideoId(target.grant.identity) === addonVideoId(expected);
}
async function context(ctx: Ctx) {
  const {db,user} = await requireUser();
  const {id:room} = await ctx.params;
  if (!isUuid(room)) throw fail(404,"Room not found.");
  const {data,error} = await db.from("rooms").select("id,owner_id").eq("id",room).maybeSingle();
  if (error) throw fail(503,"Could not check room access.");
  if (!data) throw fail(404,"Room not found.");
  const {data:registered,error:registrationError} = await db.from("room_addons").select("addon_id").eq("room_id",room);
  if (registrationError) throw fail(503,"Could not read room providers.");
  const providers = activeRoomProviders(await addonAuthorization.providers(),(registered ?? []).map(r=>r.addon_id));
  const canAdd = data.owner_id === user.id && (await db.rpc("am_i_admin")).data === true;
  return {db,room,providers,canAdd};
}
function byMedia<T extends {eq: (column: string, value: never) => T; is: (column: string, value: null) => T}>(query: T, media: CatalogueIdentity): T {
  // PostgREST query builders vary by table; the same identity columns are present on both.
  const q = query.eq("tmdb_id",(media.type === "episode" ? media.seriesId : media.id) as never)
    .eq("media_type",(media.type === "episode" ? "tv" : media.type) as never);
  return media.type === "episode" ? q.eq("season_number",media.season as never).eq("episode_number",media.episode as never) : q.is("season_number",null).is("episode_number",null);
}
async function sourceTarget(row: SourceRow, room: string, media: CatalogueIdentity, db: DB): Promise<DiscoveryTarget|null> {
  if (!eligibleForDiscovery(row,media,room)) return null;
  await requirePublishedEdition(db,row);
  const grant = await addonAuthorization.source(row);
  return grant ? {row,grant} : null;
}
type EditionMetadata = Pick<SourceRow,"title"|"year"|"license"|"attribution"|"tmdb_id"|"media_type"|"season_number"|"episode_number"> & {id:string;active:boolean};
async function editionTarget(edition: EditionMetadata, room: string, media: CatalogueIdentity): Promise<DiscoveryTarget|null> {
  if (!edition.active || !matchesIdentity(edition,media)) return null;
  const item = streamEdition(edition.id);
  if (!item || !("identity" in item) || item.tmdbId !== edition.tmdb_id ||
      (item.identity.type === "movie" ? media.type !== "movie" : media.type !== "episode" ||
        item.identity.season !== media.season || item.identity.episode !== media.episode)) return null;
  // Independently published metadata + the local operator grant are both required.
  // This temporary row is only for discovery; no playback until RPC creates a real room source.
  const row: SourceRow = {
    ...edition, id:edition.id, room_id:room, ref:edition.id, provider:"reviewed_torrent", kind:"mp4",
    status:"ready",rights_confirmed:true,provider_config:null,renditions:[],subtitles:[],duration_s:null,
    synopsis:"",still:null,error:null,created_at:"",
  };
  const grant = await addonAuthorization.source(row);
  return grant ? {row,grant,editionId:edition.id} : null;
}
const errorReply = (error: unknown) => {
  if (error instanceof Response) return error;
  if (error instanceof PlaybackIssue) return Response.json({error:error.message,code:error.code},{status:error.status,headers:noStore});
  return fail(502,"A provider or catalogue lookup failed. Try again or choose another source.");
};

export const GET = handler(async (req: Request, ctx: Ctx) => {
  const c = await context(ctx);
  const fields = mediaFields.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  const media = fields.success ? identity(fields.data) : null;
  if (!media) return fail(400,"Choose a movie or exact episode.");
  const {data,error} = await byMedia(c.db.from("media_sources").select("*").eq("status","ready").eq("rights_confirmed",true)
    .in("provider",["direct","managed","reviewed_torrent"]).or(`room_id.is.null,room_id.eq.${c.room}`),media).order("id").limit(24);
  if (error) return fail(503,"Could not look up room sources.");
  const rows = (data ?? []) as SourceRow[];
  const targets: Promise<DiscoveryTarget|null>[] = rows.map(row=>sourceTarget(row,c.room,media,c.db));
  if (c.canAdd) {
    const {data:editions,error:editionError} = await byMedia(c.db.from("licensed_stream_editions").select("*").eq("active",true),media).order("id").limit(24);
    if (editionError) return fail(503,"Could not look up published editions.");
    const existing = new Set(rows.filter(r=>r.provider==="reviewed_torrent").map(r=>r.ref));
    targets.push(...((editions ?? []) as EditionMetadata[]).filter(e=>!existing.has(e.id)).map(e=>editionTarget(e,c.room,media)));
  }
  const settled = await Promise.allSettled(targets);
  const ready = settled.flatMap(r=>r.status==="fulfilled" && r.value ? [r.value] : []);
  try {
    const expected = c.providers.length ? await providerIdentity(media) : null;
    const matching = ready.filter(t=>sameProviderIdentity(t,expected));
    const result = await discoverTitleAddonChoices(c.providers,expected,matching);
    return Response.json({...result, providerCount:c.providers.length,
      incomplete: settled.some(r=>r.status==="rejected") || ready.length !== matching.length || rows.length===24},{headers:noStore});
  } catch (error) { return errorReply(error); }
});

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const c = await context(ctx);
  const parsed = selection.safeParse(await req.json().catch(()=>null));
  const media = parsed.success ? identity(parsed.data) : null;
  if (!parsed.success || !media) return fail(400,"Choose a provider source for this movie or exact episode.");
  const v = parsed.data;
  const provider = c.providers.find(p=>p.id===v.addon);
  if (!provider) return fail(404,"This provider is no longer registered in this room.");
  try {
    let target: DiscoveryTarget|null;
    if (v.sourceId) {
      const {data,error} = await c.db.from("media_sources").select("*").eq("id",v.sourceId).maybeSingle();
      if (error) return fail(503,"Could not read selected source.");
      target = data ? await sourceTarget(data as SourceRow,c.room,media,c.db) : null;
    } else {
      if (!c.canAdd || v.rights!==true) return fail(403,"The room administrator must confirm permission for this edition.");
      const {data,error} = await c.db.from("licensed_stream_editions").select("*").eq("id",v.editionId!).eq("active",true).maybeSingle();
      if (error) return fail(503,"Could not check licensed edition.");
      target = data ? await editionTarget(data as EditionMetadata,c.room,media) : null;
    }
    if (!target) return fail(404,"This source is no longer available for this title.");
    const expected = await providerIdentity(media);
    if (!sameProviderIdentity(target,expected)) return fail(409,"The provider identity does not match this title.");
    let streams = await recheckAddonChoice(provider,target);
    let match=selectAddonMatch(provider,target,streams,v.choiceId);
    if (!match) return fail(409,"The selected stream is unavailable or ambiguous. Refresh the results.");
    const chosenId=addonChoiceId(provider,target,match);
    if (target.editionId) {
      const {data:id,error} = await c.db.rpc("add_reviewed_stream",{p_room:c.room,p_catalog:target.editionId,p_rights:true});
      if (error || !id) return fail(409,"Could not add this licensed edition to the room.");
      const {data:row,error:rowError} = await c.db.from("media_sources").select("*").eq("id",id).maybeSingle();
      if (rowError || !row) return fail(503,"Could not load the new room source.");
      const actual = await sourceTarget(row as SourceRow,c.room,media,c.db);
      if (!actual || !sameProviderIdentity(actual,expected)) return fail(409,"This edition is no longer available.");
      target = actual;
      streams = await recheckAddonChoice(provider,target);
      match=selectAddonMatch(provider,target,streams,chosenId);
      if (!match) return fail(409,"The selected stream changed during registration. Refresh the results.");
    }
    const prepared = await prepareAddonPlayback(target.row,[match]);
    return Response.json({sourceId:target.row.id,prepared},{headers:noStore});
  } catch (error) { return errorReply(error); }
});
