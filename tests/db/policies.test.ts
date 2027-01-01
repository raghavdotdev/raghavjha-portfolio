// Runs against the local Supabase stack with the same public key a browser has.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
process.loadEnvFile(".env.local");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error("These tests only run against a local Supabase.");
const REEL = "a0000000-0000-4000-8000-0000000000ff";
const make = () => createClient(url, key, { auth: { persistSession: false } });
const member = async () => { const c = make(); const { data } = await c.auth.signUp({ email: `t${crypto.randomUUID()}@example.com`, password: "test-only-pass", options: { data: { display_name: "Tester" } } }); return { c, id: data.user!.id }; };
const guest = async () => { const c = make(); const { data } = await c.auth.signInAnonymously({ options: { data: { display_name: "Guest" } } }); return { c, id: data.user!.id }; };

let owner: { c: SupabaseClient; id: string }, friend: typeof owner, stranger: typeof owner, room: string, token: string;
beforeAll(async () => {
  [owner, friend, stranger] = await Promise.all([member(), guest(), member()]);
  room = (await owner.c.rpc("create_room", { p_name: "Policy test" })).data;
  token = (await owner.c.from("room_invites").select("token").single()).data!.token;
  expect((await friend.c.rpc("join_room", { p_token: token })).data).toBe(room);
});

describe("strangers", () => {
  it("see nothing in any table", async () => {
    await owner.c.from("messages").insert({ room_id: room, user_id: owner.id, body: "private" });
    for (const t of ["rooms", "room_members", "room_invites", "playback_state", "messages", "watchlist", "watch_history", "movie_nights", "transcode_jobs", "subtitle_tracks"]) {
      const { data, error } = await stranger.c.from(t).select("*");
      expect(error, t).toBeNull(); expect(data, t).toEqual([]);
    }
    expect((await stranger.c.from("profiles").select("id")).data).toEqual([{ id: stranger.id }]);
  });
  it("cannot write, control playback, or manage the room", async () => {
    expect((await stranger.c.from("messages").insert({ room_id: room, user_id: stranger.id, body: "x" })).error).not.toBeNull();
    expect((await stranger.c.rpc("set_playback", { p_room: room, p_action: "load", p_source: REEL })).error?.message).toContain("not_a_member");
    for (const f of ["rotate_invite", "remove_partner"]) expect((await stranger.c.rpc(f, { p_room: room })).error?.message).toContain("owner_only");
    expect((await stranger.c.from("room_members").insert({ room_id: room, user_id: stranger.id })).error).not.toBeNull();
  });
  it("cannot take a third seat from two full accounts, or use a wrong link", async () => {
    const [a, b, c] = await Promise.all([member(), member(), member()]);
    const r = (await a.c.rpc("create_room", { p_name: "Full" })).data;
    const t = (await a.c.from("room_invites").select("token").eq("room_id", r).single()).data!.token;
    const both = await Promise.all([b.c.rpc("join_room", { p_token: t }), c.c.rpc("join_room", { p_token: t })]);   // a genuine race
    expect(both.filter((x) => !x.error)).toHaveLength(1);
    expect(both.find((x) => x.error)?.error?.message).toContain("room_full");
    expect((await c.c.rpc("join_room", { p_token: "nope" })).error?.message).toContain("invite_invalid");
  });
  it("signed out, get nothing at all", async () => {
    const anon = make();
    for (const t of ["rooms", "messages", "media_sources", "profiles"]) expect((await anon.from(t).select("*")).error, t).not.toBeNull();
    expect((await anon.rpc("server_now")).error).not.toBeNull();
  });
  it("cannot listen to the room's live channel", async () => {
    const join = (c: SupabaseClient) => new Promise<string>((res) => { void c.realtime.setAuth().then(() => c.channel(`room:${room}`, { config: { private: true } }).subscribe((s) => s !== "CLOSED" && res(s))); });
    const [no, yes] = await Promise.all([join(stranger.c), join(friend.c)]);
    expect(no).toBe("CHANNEL_ERROR"); expect(yes).toBe("SUBSCRIBED");
    await Promise.all([stranger.c.removeAllChannels(), friend.c.removeAllChannels()]);
  });
});
describe("films an administrator links", () => {
  const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
  const args = (p: object = {}) => ({ p_room: room, p_tmdb: 77, p_title: "Linked", p_year: 2008, p_synopsis: "", p_still: null, p_kind: "mp4", p_ref: "https://x.test/720.mp4", p_renditions: [{ height: 360, kbps: 600, ref: "https://x.test/360.mp4" }, { height: 720, kbps: 1800, ref: "https://x.test/720.mp4" }], p_duration: 60, p_license: "CC BY", ...p });
  it("can only be added, changed or removed by an administrator", async () => {
    // Before anyone is an admin, not even the room's owner may do this, nor make themselves one.
    const email = (await owner.c.auth.getUser()).data.user!.email!;
    expect((await owner.c.rpc("am_i_admin")).data).toBe(false);
    expect((await owner.c.rpc("save_managed_source", args())).error?.message).toContain("admin_only");
    expect((await owner.c.from("admins").insert({ email })).error).not.toBeNull();
    expect((await owner.c.from("admins").select("*")).error).not.toBeNull();
    expect((await owner.c.from("media_sources").insert({ room_id: room, title: "x", kind: "mp4", provider: "managed", ref: "https://x.test/a.mp4", tmdb_id: 1, media_type: "movie", uploaded_by: owner.id, rights_confirmed: true })).error).not.toBeNull();

    expect((await admin.from("admins").insert({ email })).error).toBeNull();
    try {
      expect((await owner.c.rpc("am_i_admin")).data).toBe(true);
      const id = (await owner.c.rpc("save_managed_source", args())).data;
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      expect((await owner.c.rpc("save_managed_source", args({ p_title: "Renamed" }))).data).toBe(id);   // replaces, keeps its ID
      expect((await owner.c.rpc("save_managed_source", args({ p_ref: "javascript:1" }))).error).not.toBeNull();
      expect((await owner.c.rpc("save_managed_source", args({ p_renditions: [{ height: 360, kbps: 1, ref: "magnet:?x" }] }))).error?.message).toContain("bad_link");

      // The other person can watch it and nothing more; a stranger cannot see it at all.
      expect((await friend.c.from("media_sources").select("title").eq("id", id)).data).toEqual([{ title: "Renamed" }]);
      expect((await friend.c.rpc("am_i_admin")).data).toBe(false);
      expect((await friend.c.rpc("save_managed_source", args())).error?.message).toContain("admin_only");
      expect((await friend.c.from("media_sources").update({ title: "hacked" }).eq("id", id).select()).data).toEqual([]);
      expect((await friend.c.from("media_sources").delete().eq("id", id).select()).data).toEqual([]);
      expect((await stranger.c.from("media_sources").select("id").eq("id", id)).data).toEqual([]);
      expect((await owner.c.from("media_sources").delete().eq("id", id).select("id")).data).toEqual([{ id }]);
      const other = (await stranger.c.rpc("create_room", { p_name: "Elsewhere" })).data;
      expect((await owner.c.rpc("save_managed_source", args({ p_room: other }))).error?.message).toContain("not_a_member");
    } finally { await admin.from("admins").delete().eq("email", email); }
  });
});
describe("reviewed progressive sources", () => {
  const service = createClient(url, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
  it("restricts creation to the confirmed room admin, deduplicates and keeps access room-local", async () => {
    const email = (await owner.c.auth.getUser()).data.user!.email!;
    expect((await owner.c.rpc("add_reviewed_stream", { p_room: room, p_catalog: "sintel", p_rights: true })).error).not.toBeNull();
    expect((await service.from("admins").insert({ email })).error).toBeNull();
    let id: string | undefined;
    try {
      const args = { p_room: room, p_catalog: "sintel", p_rights: true };
      for (const c of [friend.c, stranger.c, make()]) expect((await c.rpc("add_reviewed_stream", args)).error).not.toBeNull();
      expect((await owner.c.rpc("add_reviewed_stream", { ...args, p_catalog: "arbitrary" })).error).not.toBeNull();
      expect((await owner.c.rpc("add_reviewed_stream", { ...args, p_rights: false })).error).not.toBeNull();
      expect((await owner.c.from("media_sources").insert({ room_id: room, title: "Forged", kind: "mp4", provider: "reviewed_torrent", ref: "sintel", uploaded_by: owner.id, rights_confirmed: true })).error).not.toBeNull();
      const grantId = "licensed-" + "a".repeat(64);
      const fixture = {id:grantId,title:"Test edition",year:2026,license:"Owner permission",attribution:"Test only",active:false,tmdb_id:123,media_type:"tv",season_number:1,episode_number:2};
      expect((await owner.c.from("licensed_stream_editions").insert(fixture)).error).not.toBeNull();
      expect((await owner.c.rpc("add_reviewed_stream",{...args,p_catalog:grantId})).error).not.toBeNull();
      expect((await service.from("licensed_stream_editions").insert(fixture)).error).toBeNull();
      try {
        expect((await owner.c.from("licensed_stream_editions").select("id").eq("id",grantId)).data).toEqual([]);
        expect((await owner.c.rpc("add_reviewed_stream",{...args,p_catalog:grantId})).error).not.toBeNull();
        expect((await service.from("licensed_stream_editions").update({active:true}).eq("id",grantId)).error).toBeNull();
        const licensed = await owner.c.rpc("add_reviewed_stream",{...args,p_catalog:grantId});
        expect(licensed.error).toBeNull();
        expect((await friend.c.from("media_sources").select("tmdb_id,media_type,season_number,episode_number").eq("id",licensed.data).single()).data).toEqual({tmdb_id:123,media_type:"tv",season_number:1,episode_number:2});
        expect((await friend.c.rpc("add_reviewed_stream",{...args,p_catalog:grantId})).error).not.toBeNull();
        await service.from("media_sources").delete().eq("id",licensed.data);
      } finally {
        await service.from("licensed_stream_editions").delete().eq("id",grantId);
      }
      const added = await owner.c.rpc("add_reviewed_stream", args);
      expect(added.error).toBeNull();
      id = added.data;
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      expect((await owner.c.rpc("add_reviewed_stream", args)).data).toBe(id);
      expect((await friend.c.from("media_sources").select("provider,ref").eq("id", id)).data).toEqual([{ provider: "reviewed_torrent", ref: "sintel" }]);
      expect((await stranger.c.from("media_sources").select("id").eq("id", id)).data).toEqual([]);
      expect((await friend.c.from("media_sources").update({ title: "Forged" }).eq("id", id).select("id")).data).toEqual([]);
      expect((await friend.c.from("media_sources").delete().eq("id", id).select("id")).data).toEqual([]);
      expect((await owner.c.from("media_sources").delete().eq("id", id).select("id")).data).toEqual([{ id }]);
    } finally {
      if (id) await service.from("media_sources").delete().eq("id", id);
      await service.from("admins").delete().eq("email", email);
    }
  });
});

describe("members", () => {
  it("cannot impersonate, forge library films, or reach another room's files", async () => {
    expect((await friend.c.from("messages").insert({ room_id: room, user_id: owner.id, body: "x" })).error).not.toBeNull();
    const base = { title: "x", kind: "mp4", uploaded_by: friend.id, rights_confirmed: true };
    expect((await friend.c.from("media_sources").insert({ ...base, room_id: null, provider: "direct", ref: "https://x.test/a.mp4" })).error).not.toBeNull();
    expect((await friend.c.from("media_sources").insert({ ...base, room_id: room, provider: "storage", ref: `rooms/${crypto.randomUUID()}/a.mp4` })).error).not.toBeNull();
    expect((await friend.c.from("media_sources").insert({ ...base, room_id: room, provider: "direct", ref: "javascript:alert(1)" })).error).not.toBeNull();
    expect((await friend.c.from("media_sources").insert({ ...base, room_id: room, provider: "direct", ref: "https://x.test/a.mp4", rights_confirmed: false })).error).not.toBeNull();
    expect((await friend.c.rpc("claim_transcode_job")).error).not.toBeNull();
    expect((await friend.c.rpc("create_room", { p_name: "x" })).error?.message).toContain("guests_cannot_open_rooms");
  });
  it("hold and release playback together", async () => {
    const st = async (p: PromiseLike<{ data: unknown }>) => (await p).data as { playing: boolean; held: boolean; position: number; version: number };
    await owner.c.rpc("set_playback", { p_room: room, p_action: "load", p_source: REEL, p_position: 10 });
    expect(await st(owner.c.rpc("set_playback", { p_room: room, p_action: "play", p_source: REEL }))).toMatchObject({ playing: true, held: false });
    const rep = (c: SupabaseClient, b: boolean) => st(c.rpc("report_buffering", { p_room: room, p_source: REEL, p_buffering: b, p_position: null }));
    expect(await rep(friend.c, true)).toMatchObject({ playing: true, held: true });
    expect(await rep(owner.c, true)).toMatchObject({ held: true });
    expect(await rep(friend.c, false)).toMatchObject({ held: true });      // still waiting for the other
    expect(await rep(owner.c, false)).toMatchObject({ held: false });
    await rep(friend.c, true);
    expect(await st(owner.c.rpc("stop_waiting", { p_room: room }))).toMatchObject({ held: false });
    await rep(friend.c, true);
    await owner.c.from("rooms").update({ pause_on_buffer: false }).eq("id", room);
    expect(await st(owner.c.from("playback_state").select("*").single())).toMatchObject({ held: false, playing: true });
    // A late press about a different film changes nothing.
    const before = await st(owner.c.from("playback_state").select("*").single());
    expect((await st(owner.c.rpc("set_playback", { p_room: room, p_action: "pause", p_source: "a0000000-0000-4000-8000-000000000001" }))).version).toBe(before.version);
  });
  it("a guest can reclaim their seat with the link; the old session is out", async () => {
    await friend.c.from("messages").insert({ room_id: room, user_id: friend.id, body: "remember me" });
    const again = await guest();
    expect((await again.c.rpc("join_room", { p_token: token })).data).toBe(room);
    expect((await friend.c.from("rooms").select("id")).data).toEqual([]);
    expect((await again.c.from("messages").select("user_id").eq("body", "remember me").single()).data).toEqual({ user_id: again.id });
    expect((await owner.c.from("room_members").select("user_id")).data).toHaveLength(2);
    await owner.c.rpc("rotate_invite", { p_room: room });
    expect((await (await guest()).c.rpc("join_room", { p_token: token })).error?.message).toContain("invite_invalid");
  });
});


describe("private torrent imports", () => {
  const service = createClient(url, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
  it("only the service can queue an import for an administrator-owned room", async () => {
    const email = (await owner.c.auth.getUser()).data.user!.email!;
    const id = crypto.randomUUID();
    const args = { p_id: id, p_room: room, p_title: "Synthetic torrent", p_license: "Original test material", p_ext: "mp4", p_duration: 2, p_tmdb: 345 };
    expect((await service.rpc("check_torrent_import_room", { p_room: room })).error).not.toBeNull();
    expect((await service.rpc("queue_torrent_import", args)).error).not.toBeNull();
    expect((await service.from("admins").insert({ email })).error).toBeNull();
    try {
      expect((await service.rpc("check_torrent_import_room", { p_room: room })).data).toBe(owner.id);
      for (const c of [owner.c, friend.c, stranger.c, make()]) {
        expect((await c.rpc("check_torrent_import_room", { p_room: room })).error).not.toBeNull();
        expect((await c.rpc("queue_torrent_import", args)).error).not.toBeNull();
      }
      expect((await service.rpc("queue_torrent_import", { ...args, p_ext: "../bad" })).error).not.toBeNull();
      expect((await service.rpc("queue_torrent_import", args)).data).toBe(id);
      const ref = `rooms/${room}/${id}/original.mp4`;
      expect((await friend.c.from("media_sources").select("provider,ref,status,tmdb_id").eq("id", id)).data).toEqual([{ provider: "storage", ref, status: "processing", tmdb_id: 345 }]);
      expect((await stranger.c.from("media_sources").select("id").eq("id", id)).data).toEqual([]);
      expect((await service.from("transcode_jobs").select("input_key,status").eq("source_id", id)).data).toEqual([{ input_key: ref, status: "queued" }]);
      // No partial second source or job is created by a duplicate import ID.
      expect((await service.rpc("queue_torrent_import", args)).error).not.toBeNull();
    } finally {
      await service.from("media_sources").delete().eq("id", id);
      await service.from("admins").delete().eq("email", email);
    }
  });
});


describe("episode source identity",()=>{
  it("enforces exact episode coordinates and existing room/source rights",async()=>{
    const row = {room_id:room,uploaded_by:owner.id,title:"Owned episode",provider:"local",kind:"file",ref:"episode.mp4",rights_confirmed:true,tmdb_id:42,media_type:"tv",season_number:0,episode_number:1};
    const created=await owner.c.from("media_sources").insert(row).select("id,season_number,episode_number").single();
    expect(created.error).toBeNull();
    expect(created.data).toMatchObject({season_number:0,episode_number:1});
    expect((await stranger.c.from("media_sources").select("id").eq("id",created.data!.id)).data).toEqual([]);
    expect((await friend.c.from("media_sources").select("id").eq("id",created.data!.id)).data).toHaveLength(1);
    for(const invalid of [{season_number:null},{episode_number:0},{media_type:"movie"},{rights_confirmed:false},{provider:"reviewed_torrent",kind:"mp4",ref:"sintel"}]){
      expect((await owner.c.from("media_sources").insert({...row,...invalid})).error).not.toBeNull();
    }
    expect((await stranger.c.from("media_sources").insert({...row,uploaded_by:stranger.id})).error).not.toBeNull();
    await owner.c.from("media_sources").delete().eq("id",created.data!.id);
  });
});


describe("room provider discovery registration visibility", () => {
  it("allows room members to read registered IDs without granting registration writes", async () => {
    const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, {auth:{persistSession:false}});
    const entry = {room_id:room,addon_id:"fixture-provider"};
    expect((await admin.from("room_addons").insert(entry)).error).toBeNull();
    try {
      expect((await owner.c.from("room_addons").select("addon_id").eq("room_id",room)).data).toContainEqual({addon_id:entry.addon_id});
      expect((await friend.c.from("room_addons").select("addon_id").eq("room_id",room)).data).toContainEqual({addon_id:entry.addon_id});
      expect((await stranger.c.from("room_addons").select("addon_id").eq("room_id",room)).data).toEqual([]);
      expect((await friend.c.from("room_addons").insert({...entry,addon_id:"unapproved"})).error).not.toBeNull();
      expect((await friend.c.from("room_addons").delete().eq("room_id",room).eq("addon_id",entry.addon_id).select("addon_id")).data).toEqual([]);
      expect((await admin.from("room_addons").select("addon_id").eq("room_id",room).eq("addon_id",entry.addon_id)).data).toEqual([{addon_id:entry.addon_id}]);
    } finally { await admin.from("room_addons").delete().eq("room_id",room).eq("addon_id",entry.addon_id); }
  });
});
