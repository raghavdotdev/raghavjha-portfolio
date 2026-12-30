-- Films an administrator links to a TMDB ID. They belong to one room, so nobody else who
-- signs up can see the addresses. Only an administrator can add, change or remove them.

-- Filled in from the SQL editor only. No signed-in user can read or write it.
create table public.admins (
  email text primary key check (email = lower(email))
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;
grant all on public.admins to service_role;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u join public.admins a on a.email = lower(u.email)
                 where u.id = (select auth.uid()) and u.email_confirmed_at is not null
                   and not coalesce(u.is_anonymous, false));
$$;
revoke execute on function private.is_admin() from public;
grant execute on function private.is_admin() to authenticated;

create function public.am_i_admin() returns boolean
language sql stable set search_path = '' as $$ select private.is_admin(); $$;

alter table public.media_sources drop constraint media_sources_provider_check;
alter table public.media_sources add constraint media_sources_provider_check
  check (provider in ('bundled','direct','archive','storage','local','configured','managed'));
alter table public.media_sources add constraint media_sources_managed_check
  check (provider <> 'managed' or (room_id is not null and tmdb_id is not null and media_type = 'movie'
    and kind in ('mp4','hls') and ref ~ '^(https://|http://localhost[:/])'));
create unique index media_sources_managed on public.media_sources(room_id, tmdb_id) where provider = 'managed';

-- Restrictive: these narrow the existing "members may…" rules instead of adding to them.
create policy "managed films are added by function" on public.media_sources as restrictive
  for insert to authenticated with check (provider <> 'managed');
create policy "managed films are edited by function" on public.media_sources as restrictive
  for update to authenticated using (provider <> 'managed') with check (provider <> 'managed');
create policy "managed films are removed by an admin" on public.media_sources as restrictive
  for delete to authenticated using (provider <> 'managed' or private.is_admin());

-- One managed video per film per room: saving the same film again replaces its links and
-- keeps its ID, so history, plans and subtitles survive.
create function public.save_managed_source(p_room uuid, p_tmdb int, p_title text, p_year int, p_synopsis text,
  p_still text, p_kind text, p_ref text, p_renditions jsonb, p_duration double precision, p_license text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.is_admin() then raise exception 'admin_only'; end if;
  if not private.is_member(p_room) then raise exception 'not_a_member'; end if;
  if p_kind = 'mp4' and (jsonb_array_length(p_renditions) = 0 or exists (
      select 1 from jsonb_array_elements(p_renditions) r where coalesce(r->>'ref', '') !~ '^(https://|http://localhost[:/])'
    )) then raise exception 'bad_link'; end if;
  insert into public.media_sources as m (room_id, title, year, synopsis, provider, kind, ref, license, still,
      tmdb_id, media_type, duration_s, renditions, status, uploaded_by, rights_confirmed)
    values (p_room, p_title, p_year, p_synopsis, 'managed', p_kind, p_ref, p_license, p_still,
      p_tmdb, 'movie', p_duration, p_renditions, 'ready', auth.uid(), true)
  on conflict (room_id, tmdb_id) where provider = 'managed' do update set title = excluded.title, year = excluded.year,
    synopsis = excluded.synopsis, kind = excluded.kind, ref = excluded.ref, license = excluded.license, still = excluded.still,
    duration_s = excluded.duration_s, renditions = excluded.renditions, uploaded_by = excluded.uploaded_by
  returning m.id into v_id;
  return v_id;
end $$;

do $$ declare f text; begin
  foreach f in array array['am_i_admin()',
    'save_managed_source(uuid,int,text,int,text,text,text,text,jsonb,double precision,text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
