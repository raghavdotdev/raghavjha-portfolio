-- Metadata-only registry for operator-reviewed editions. The exact file/hash grant
-- lives separately on the private streaming host; neither room admins nor providers
-- can write this registry or create a new grant.
create table public.licensed_stream_editions (
  id text primary key check (id ~ '^licensed-[0-9a-f]{64}$'),
  title text not null check (char_length(title) between 1 and 200),
  year integer not null check (year between 1870 and 2100),
  license text not null check (char_length(license) between 1 and 120),
  attribution text not null check (char_length(attribution) between 1 and 500),
  tmdb_id integer check (tmdb_id > 0),
  media_type text check (media_type in ('movie','tv')),
  season_number integer,
  episode_number integer,
  active boolean not null default false,
  check ((tmdb_id is null and media_type is null and season_number is null and episode_number is null)
    or (tmdb_id is not null and media_type is not null and (
      (media_type = 'movie' and season_number is null and episode_number is null)
      or (media_type = 'tv' and season_number is not null and episode_number is not null
        and season_number between 0 and 9999 and episode_number between 1 and 9999))))
);
alter table public.licensed_stream_editions enable row level security;
revoke all on public.licensed_stream_editions from anon, authenticated;
grant select on public.licensed_stream_editions to authenticated;
grant select,insert,update,delete on public.licensed_stream_editions to service_role;
create policy licensed_editions_read on public.licensed_stream_editions for select to authenticated using (active);

alter table public.media_sources drop constraint reviewed_torrent_valid;
alter table public.media_sources add constraint reviewed_torrent_valid check (provider <> 'reviewed_torrent' or (
  room_id is not null and kind = 'mp4' and rights_confirmed and provider_config is null
  and (ref in ('big-buck-bunny','sintel','tears-of-steel') or ref ~ '^licensed-[0-9a-f]{64}$') and status = 'ready'
));

-- Exact episode metadata is allowed for the new operator-only progressive rows.
alter table public.media_sources drop constraint media_sources_episode_identity;
alter table public.media_sources add constraint media_sources_episode_identity check (
  (season_number is null and episode_number is null) or (
    season_number is not null and episode_number is not null
    and season_number between 0 and 9999 and episode_number between 1 and 9999
    and tmdb_id is not null and tmdb_id > 0
    and media_type is not null and media_type = 'tv' and room_id is not null and rights_confirmed
    and (provider in ('direct','archive','storage','local','configured')
      or (provider = 'reviewed_torrent' and ref ~ '^licensed-[0-9a-f]{64}$'))
  )
);

create or replace function private.add_reviewed_stream(p_room uuid, p_catalog text, p_rights boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_owner uuid; v_title text; v_year int; v_license text; v_attribution text; v_tmdb int; v_type text; v_season int; v_episode int;
begin
  if auth.uid() is null or not private.is_admin() or not private.is_member(p_room) then
    raise exception 'admin_owner_only';
  end if;
  select owner_id into v_owner from public.rooms where id = p_room for update;
  if v_owner is distinct from auth.uid() then raise exception 'admin_owner_only'; end if;
  if p_rights is distinct from true then raise exception 'rights_required'; end if;
  case p_catalog
    when 'big-buck-bunny' then v_title := 'Big Buck Bunny'; v_year := 2008; v_attribution := 'Blender Foundation · https://peach.blender.org/about/';
    when 'sintel' then v_title := 'Sintel'; v_year := 2010; v_attribution := 'Blender Foundation · https://durian.blender.org/sharing/';
    when 'tears-of-steel' then v_title := 'Tears of Steel'; v_year := 2012; v_attribution := 'Blender Foundation · https://mango.blender.org/about/';
    else
      select title,year,license,attribution,tmdb_id,media_type,season_number,episode_number into v_title,v_year,v_license,v_attribution,v_tmdb,v_type,v_season,v_episode
      from public.licensed_stream_editions where id = p_catalog and active;
      if not found then raise exception 'reviewed_catalogue_only'; end if;
  end case;
  select id into v_id from public.media_sources
    where room_id = p_room and provider = 'reviewed_torrent' and ref = p_catalog;
  if v_id is not null then return v_id; end if;
  insert into public.media_sources (room_id,title,year,provider,kind,ref,status,uploaded_by,rights_confirmed,license,attribution,tmdb_id,media_type,season_number,episode_number)
  values (p_room,left(v_title,185) || ' · Progressive',v_year,'reviewed_torrent','mp4',p_catalog,'ready',v_owner,true,coalesce(v_license,'CC BY 3.0'),v_attribution,v_tmdb,v_type,v_season,v_episode)
  returning id into v_id;
  return v_id;
end;
$$;
