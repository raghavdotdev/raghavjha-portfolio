-- The progressive worker accepts only pinned, reviewed catalogue IDs; no URLs or magnets.
alter table public.media_sources drop constraint media_sources_provider_check;
alter table public.media_sources add constraint media_sources_provider_check
  check (provider in ('bundled','direct','archive','storage','local','configured','managed','reviewed_torrent'));
alter table public.media_sources add constraint reviewed_torrent_valid
  check (provider <> 'reviewed_torrent' or (
    room_id is not null and kind = 'mp4' and rights_confirmed and provider_config is null
    and ref in ('big-buck-bunny','sintel','tears-of-steel') and status = 'ready'
  ));
create unique index reviewed_torrent_once_per_room on public.media_sources(room_id, ref)
  where provider = 'reviewed_torrent';

-- Existing permissive member policies must not allow fabricated progressive rows.
create policy reviewed_torrent_insert_rpc_only on public.media_sources as restrictive
  for insert to authenticated with check (provider <> 'reviewed_torrent');
create policy reviewed_torrent_no_client_edits on public.media_sources as restrictive
  for update to authenticated using (provider <> 'reviewed_torrent') with check (provider <> 'reviewed_torrent');
create policy reviewed_torrent_owner_removes on public.media_sources as restrictive
  for delete to authenticated using (provider <> 'reviewed_torrent' or (
    private.is_admin() and exists (select 1 from public.rooms r where r.id = room_id and r.owner_id = (select auth.uid()))
  ));

-- Keep the privileged implementation in the non-exposed schema. The wrapper is
-- security invoker; callers must still pass all checks, even via direct RPC.
create function private.add_reviewed_stream(p_room uuid, p_catalog text, p_rights boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_owner uuid; v_title text; v_year int; v_license text;
begin
  if auth.uid() is null or not private.is_admin() or not private.is_member(p_room) then
    raise exception 'admin_owner_only';
  end if;
  select owner_id into v_owner from public.rooms where id = p_room for update;
  if v_owner is distinct from auth.uid() then raise exception 'admin_owner_only'; end if;
  if p_rights is distinct from true then raise exception 'rights_required'; end if;
  case p_catalog
    when 'big-buck-bunny' then v_title := 'Big Buck Bunny'; v_year := 2008; v_license := 'https://peach.blender.org/about/';
    when 'sintel' then v_title := 'Sintel'; v_year := 2010; v_license := 'https://durian.blender.org/sharing/';
    when 'tears-of-steel' then v_title := 'Tears of Steel'; v_year := 2012; v_license := 'https://mango.blender.org/about/';
    else raise exception 'reviewed_catalogue_only';
  end case;
  select id into v_id from public.media_sources
    where room_id = p_room and provider = 'reviewed_torrent' and ref = p_catalog;
  if v_id is not null then return v_id; end if;
  insert into public.media_sources (room_id, title, year, provider, kind, ref, status,
    uploaded_by, rights_confirmed, license, attribution)
    values (p_room, v_title || ' · Progressive', v_year, 'reviewed_torrent', 'mp4', p_catalog, 'ready',
      v_owner, true, 'CC BY 3.0', 'Blender Foundation · ' || v_license)
    returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function private.add_reviewed_stream(uuid,text,boolean) from public, anon;
grant execute on function private.add_reviewed_stream(uuid,text,boolean) to authenticated;
create function public.add_reviewed_stream(p_room uuid, p_catalog text, p_rights boolean)
returns uuid language sql security invoker set search_path = '' as $$
  select private.add_reviewed_stream(p_room,p_catalog,p_rights);
$$;
revoke execute on function public.add_reviewed_stream(uuid,text,boolean) from public, anon;
grant execute on function public.add_reviewed_stream(uuid,text,boolean) to authenticated;
