-- Afterhours core schema.
-- Every table is locked behind RLS. Anything that must be atomic (joining a
-- two-seat room, moving the shared playhead) goes through a function that runs
-- on the server clock.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ───────────────────────── tables ─────────────────────────

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Guest' check (char_length(display_name) between 1 and 40),
  avatar text not null default 'moon' check (char_length(avatar) <= 24),
  time_zone text not null default 'UTC' check (char_length(time_zone) <= 64),
  created_at timestamptz not null default now()
);

-- Optional: when this table has rows, only these confirmed emails may open rooms.
create table public.owner_allowlist (
  email text primary key check (email = lower(email))
);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  pause_on_buffer boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  buffering boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_members_user on public.room_members(user_id);

create table public.room_invites (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);

-- room_id is null for the shared public-domain library.
create table public.media_sources (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.rooms(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  year int,
  synopsis text not null default '',
  provider text not null check (provider in ('bundled','direct','archive','storage','local','configured')),
  kind text not null check (kind in ('mp4','hls','file')),
  ref text not null check (char_length(ref) between 1 and 2000),
  provider_config text,
  license text not null default '',
  attribution text not null default '',
  still text,
  tmdb_id int,
  media_type text check (media_type in ('movie','tv')),
  duration_s double precision,
  -- [{ "height": 360, "kbps": 460, "ref": "...", "bytes": 123 }]
  renditions jsonb not null default '[]',
  -- [{ "lang": "en", "label": "English", "ref": "..." }]
  subtitles jsonb not null default '[]',
  status text not null default 'ready' check (status in ('uploading','processing','ready','failed')),
  error text,
  uploaded_by uuid references public.profiles(id) on delete set null,
  rights_confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  check (room_id is null or rights_confirmed),
  check (provider <> 'bundled' or room_id is null),
  check (provider <> 'direct' or ref ~ '^https?://'),
  check (provider <> 'storage' or (ref like 'rooms/' || room_id::text || '/%' and ref not like '%..%'))
);
create index media_sources_room on public.media_sources(room_id);
create index media_sources_tmdb on public.media_sources(tmdb_id);

create table public.subtitle_tracks (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.media_sources(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 60),
  lang text not null default 'en' check (char_length(lang) <= 12),
  vtt text not null check (char_length(vtt) <= 600000),
  created_at timestamptz not null default now()
);
create index subtitle_tracks_source on public.subtitle_tracks(source_id, room_id);

create table public.transcode_jobs (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null unique references public.media_sources(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  input_key text not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  progress real not null default 0,
  attempts int not null default 0,
  error text,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  check (input_key like 'rooms/' || room_id::text || '/%' and input_key not like '%..%')
);

create table public.playback_state (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  source_id uuid references public.media_sources(id) on delete set null,
  playing boolean not null default false,          -- what the two of you want
  held boolean not null default false,             -- paused because someone is buffering
  position double precision not null default 0,    -- playhead at effective_at
  effective_at timestamptz not null default now(),
  version bigint not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index messages_room_time on public.messages(room_id, created_at desc);

create table public.watchlist (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  tmdb_id int,
  media_type text check (media_type in ('movie','tv')),
  source_id uuid references public.media_sources(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  year int,
  poster_path text,
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (tmdb_id is not null or source_id is not null)
);
create unique index watchlist_tmdb on public.watchlist(room_id, media_type, tmdb_id) where tmdb_id is not null;
create unique index watchlist_source on public.watchlist(room_id, source_id) where source_id is not null;

create table public.watch_history (
  room_id uuid not null references public.rooms(id) on delete cascade,
  source_id uuid not null references public.media_sources(id) on delete cascade,
  position double precision not null default 0,
  duration double precision,
  completed boolean not null default false,
  together boolean not null default false,
  last_watched_at timestamptz not null default now(),
  primary key (room_id, source_id)
);

create table public.movie_nights (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  source_id uuid references public.media_sources(id) on delete set null,
  starts_at timestamptz not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index movie_nights_room on public.movie_nights(room_id, starts_at);

-- ───────────────────────── helpers ─────────────────────────

create function private.is_member(p_room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members
                 where room_id = p_room and user_id = (select auth.uid()));
$$;

create function private.shares_room(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members a
                 join public.room_members b using (room_id)
                 where a.user_id = (select auth.uid()) and b.user_id = p_user);
$$;

create function private.is_topic_member(p_topic text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_topic !~ '^room:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return private.is_member(substr(p_topic, 6)::uuid);
end $$;

create function private.can_use_source(p_room uuid, p_source uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.media_sources
                 where id = p_source and (room_id is null or room_id = p_room));
$$;

revoke execute on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;

create function private.new_token() returns text
language sql volatile set search_path = '' as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;
revoke execute on function private.new_token() from public, authenticated;

-- ───────────────────────── row level security ─────────────────────────

do $$ declare t text; begin
  foreach t in array array['profiles','owner_allowlist','rooms','room_members','room_invites',
    'media_sources','subtitle_tracks','transcode_jobs','playback_state','messages','watchlist',
    'watch_history','movie_nights'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select on public.profiles, public.rooms, public.room_members, public.room_invites,
  public.media_sources, public.subtitle_tracks, public.transcode_jobs, public.playback_state,
  public.messages, public.watchlist, public.watch_history, public.movie_nights to authenticated;

grant update (display_name, avatar, time_zone)
  on public.profiles to authenticated;
create policy "see yourself and your person" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_room(id));
create policy "edit own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant update (name, pause_on_buffer), delete on public.rooms to authenticated;
create policy "members see room" on public.rooms for select to authenticated using (private.is_member(id));
create policy "members edit room" on public.rooms for update to authenticated
  using (private.is_member(id)) with check (private.is_member(id));
create policy "owner deletes room" on public.rooms for delete to authenticated
  using (owner_id = (select auth.uid()));

create policy "members see members" on public.room_members for select to authenticated
  using (private.is_member(room_id));

create policy "members see invite" on public.room_invites for select to authenticated
  using (private.is_member(room_id));

grant insert (id, room_id, title, year, synopsis, provider, kind, ref, provider_config, license,
    attribution, still, tmdb_id, media_type, duration_s, renditions, status, uploaded_by, rights_confirmed),
  update (title, year, synopsis, duration_s, renditions, status, tmdb_id, media_type),
  delete on public.media_sources to authenticated;
create policy "library is shared, uploads are private" on public.media_sources for select to authenticated
  using (room_id is null or private.is_member(room_id));
create policy "members add sources" on public.media_sources for insert to authenticated
  with check (room_id is not null and private.is_member(room_id) and uploaded_by = (select auth.uid()));
create policy "members edit sources" on public.media_sources for update to authenticated
  using (room_id is not null and private.is_member(room_id))
  with check (room_id is not null and private.is_member(room_id));
create policy "members remove sources" on public.media_sources for delete to authenticated
  using (room_id is not null and private.is_member(room_id));

grant insert, delete on public.subtitle_tracks to authenticated;
create policy "read subtitles" on public.subtitle_tracks for select to authenticated using (private.is_member(room_id));
create policy "add subtitles" on public.subtitle_tracks for insert to authenticated
  with check (private.is_member(room_id) and private.can_use_source(room_id, source_id));
create policy "remove subtitles" on public.subtitle_tracks for delete to authenticated using (private.is_member(room_id));

grant insert (source_id, room_id, input_key) on public.transcode_jobs to authenticated;
create policy "read jobs" on public.transcode_jobs for select to authenticated using (private.is_member(room_id));
create policy "queue jobs" on public.transcode_jobs for insert to authenticated
  with check (private.is_member(room_id) and private.can_use_source(room_id, source_id));

create policy "read playback" on public.playback_state for select to authenticated using (private.is_member(room_id));

grant insert (room_id, user_id, body), delete on public.messages to authenticated;
create policy "read chat" on public.messages for select to authenticated using (private.is_member(room_id));
create policy "write chat" on public.messages for insert to authenticated
  with check (private.is_member(room_id) and user_id = (select auth.uid()));
create policy "unsend own" on public.messages for delete to authenticated using (user_id = (select auth.uid()));

grant insert (room_id, tmdb_id, media_type, source_id, title, year, poster_path, added_by), delete
  on public.watchlist to authenticated;
create policy "read watchlist" on public.watchlist for select to authenticated using (private.is_member(room_id));
create policy "add watchlist" on public.watchlist for insert to authenticated
  with check (private.is_member(room_id) and added_by = (select auth.uid())
    and (source_id is null or private.can_use_source(room_id, source_id)));
create policy "remove watchlist" on public.watchlist for delete to authenticated using (private.is_member(room_id));

grant delete on public.watch_history to authenticated;
create policy "read history" on public.watch_history for select to authenticated using (private.is_member(room_id));
create policy "clear history" on public.watch_history for delete to authenticated using (private.is_member(room_id));

grant insert (room_id, title, source_id, starts_at, created_by), delete on public.movie_nights to authenticated;
create policy "read nights" on public.movie_nights for select to authenticated using (private.is_member(room_id));
create policy "plan nights" on public.movie_nights for insert to authenticated
  with check (private.is_member(room_id) and created_by = (select auth.uid())
    and (source_id is null or private.can_use_source(room_id, source_id)));
create policy "cancel nights" on public.movie_nights for delete to authenticated using (private.is_member(room_id));

-- Realtime: only the two members can listen to or speak on a room's channel.
create policy "room members receive" on realtime.messages for select to authenticated
  using (private.is_topic_member((select realtime.topic())));
create policy "room members send" on realtime.messages for insert to authenticated
  with check (private.is_topic_member((select realtime.topic())));

-- Every account, guest or not, starts with a profile.
create function private.on_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}');
begin
  insert into public.profiles(id, display_name, avatar, time_zone) values (new.id,
    coalesce(nullif(left(trim(m->>'display_name'), 40), ''), 'Guest'),
    coalesce(nullif(left(m->>'avatar', 24), ''), 'moon'),
    coalesce(nullif(left(m->>'time_zone', 64), ''), 'UTC'))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger afterhours_new_user after insert on auth.users
  for each row execute function private.on_new_user();

-- ───────────────────────── rooms & invitations ─────────────────────────

create function public.create_room(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_room uuid; v_user auth.users;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into v_user from auth.users where id = v_uid;
  if coalesce(v_user.is_anonymous, false) then raise exception 'guests_cannot_open_rooms'; end if;
  if exists (select 1 from public.owner_allowlist) and not exists (
    select 1 from public.owner_allowlist
    where email = lower(v_user.email) and v_user.email_confirmed_at is not null
  ) then raise exception 'not_on_guest_list'; end if;
  if (select count(*) from public.rooms where owner_id = v_uid) >= 5 then raise exception 'too_many_rooms'; end if;

  insert into public.rooms(name, owner_id) values (trim(p_name), v_uid) returning id into v_room;
  insert into public.room_members(room_id, user_id) values (v_room, v_uid);
  insert into public.playback_state(room_id) values (v_room);
  insert into public.room_invites(room_id, token) values (v_room, private.new_token());
  return v_room;
end $$;

-- Lets the invitation page greet someone before they sign in. Needs the full secret token.
create function public.peek_invite(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'room_id', r.id, 'room_name', r.name,
    'host_name', h.display_name, 'host_avatar', h.avatar,
    'is_member', exists (select 1 from public.room_members m where m.room_id = r.id and m.user_id = auth.uid()),
    'full', (select count(*) from public.room_members m where m.room_id = r.id) >= 2,
    'guest', (select jsonb_build_object('name', p.display_name, 'avatar', p.avatar,
                 'returnable', coalesce(u.is_anonymous, false))
              from public.room_members m join public.profiles p on p.id = m.user_id
              join auth.users u on u.id = m.user_id
              where m.room_id = r.id and m.user_id <> r.owner_id limit 1))
  from public.room_invites i join public.rooms r on r.id = i.room_id
  join public.profiles h on h.id = r.owner_id
  where i.token = p_token;
$$;

-- Two seats, enforced under a row lock. A guest who lost their cookies (Safari clears
-- them) can reopen the same link and take their own seat back; seats held by a full
-- account can never be taken this way.
create function public.join_room(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_room public.rooms; v_other uuid; v_other_anon boolean;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select r.* into v_room from public.room_invites i join public.rooms r on r.id = i.room_id
    where i.token = p_token for update of r;
  if not found then raise exception 'invite_invalid'; end if;
  if exists (select 1 from public.room_members where room_id = v_room.id and user_id = v_uid) then
    return v_room.id;
  end if;

  if (select count(*) from public.room_members where room_id = v_room.id) >= 2 then
    select m.user_id, coalesce(u.is_anonymous, false) into v_other, v_other_anon
      from public.room_members m join auth.users u on u.id = m.user_id
      where m.room_id = v_room.id and m.user_id <> v_room.owner_id;
    if v_other is null or not v_other_anon then raise exception 'room_full'; end if;
    update public.profiles n set display_name = o.display_name, avatar = o.avatar
      from public.profiles o where n.id = v_uid and o.id = v_other;
    update public.messages set user_id = v_uid where room_id = v_room.id and user_id = v_other;
    update public.watchlist set added_by = v_uid where room_id = v_room.id and added_by = v_other;
    delete from public.room_members where room_id = v_room.id and user_id = v_other;
  end if;

  insert into public.room_members(room_id, user_id) values (v_room.id, v_uid);
  return v_room.id;
end $$;

create function public.rotate_invite(p_room uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text;
begin
  if not exists (select 1 from public.rooms where id = p_room and owner_id = auth.uid()) then
    raise exception 'owner_only'; end if;
  update public.room_invites set token = private.new_token(), created_at = now()
    where room_id = p_room returning token into v_token;
  return v_token;
end $$;

create function public.remove_partner(p_room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and owner_id = auth.uid()) then
    raise exception 'owner_only'; end if;
  delete from public.room_members where room_id = p_room and user_id <> auth.uid();
  update public.room_invites set token = private.new_token(), created_at = now() where room_id = p_room;
end $$;

-- ───────────────────────── the shared playhead ─────────────────────────

create function public.server_now() returns double precision
language sql volatile set search_path = '' as $$
  select extract(epoch from clock_timestamp()) * 1000;
$$;

create function private.playhead(s public.playback_state) returns double precision
language sql volatile set search_path = '' as $$
  select case when s.playing and not s.held
    then s.position + greatest(0, extract(epoch from clock_timestamp() - s.effective_at))
    else s.position end;
$$;

-- play | pause | seek | load. Commands are serialised by the row lock and stamped with the
-- server clock, so the last press always wins and both screens agree on it.
create function public.set_playback(p_room uuid, p_action text, p_source uuid default null,
  p_position double precision default null) returns public.playback_state
language plpgsql security definer set search_path = '' as $$
declare s public.playback_state; v_wait boolean; v_lead interval := interval '350 milliseconds';
begin
  if not private.is_member(p_room) then raise exception 'not_a_member'; end if;
  if p_position is not null and (p_position < 0 or p_position > 1e6 or p_position = 'NaN') then
    raise exception 'bad_position'; end if;
  select * into s from public.playback_state where room_id = p_room for update;

  if p_action = 'load' then
    if not exists (select 1 from public.media_sources where id = p_source and status = 'ready'
        and (room_id is null or room_id = p_room)) then raise exception 'source_unavailable'; end if;
    update public.room_members set buffering = false where room_id = p_room and buffering;
    s.source_id := p_source;
    s.position := coalesce(p_position,
      (select case when completed then 0 else position end from public.watch_history
        where room_id = p_room and source_id = p_source), 0);
    s.playing := false; s.held := false; s.effective_at := clock_timestamp();
  else
    -- A press that raced with a movie change is about the old movie: ignore it.
    if s.source_id is null or p_source is distinct from s.source_id then return s; end if;
    select r.pause_on_buffer and exists (select 1 from public.room_members m
        where m.room_id = p_room and m.buffering) into v_wait
      from public.rooms r where r.id = p_room;
    s.position := coalesce(p_position, private.playhead(s));
    if p_action = 'play' then s.playing := true; s.held := v_wait;
    elsif p_action = 'pause' then s.playing := false; s.held := false;
    elsif p_action = 'seek' then s.held := s.playing and v_wait;
    else raise exception 'bad_action'; end if;
    s.effective_at := clock_timestamp() + case when s.playing then v_lead else interval '0' end;
  end if;

  update public.playback_state set source_id = s.source_id, playing = s.playing, held = s.held,
    position = s.position, effective_at = s.effective_at, version = version + 1,
    updated_by = auth.uid(), updated_at = clock_timestamp()
    where room_id = p_room returning * into s;
  return s;
end $$;

create function private.settle_hold(p_room uuid, p_position double precision) returns public.playback_state
language plpgsql security definer set search_path = '' as $$
declare s public.playback_state; v_wait boolean; v_now double precision;
begin
  select * into s from public.playback_state where room_id = p_room for update;
  select r.pause_on_buffer and exists (select 1 from public.room_members m
      where m.room_id = p_room and m.buffering) into v_wait
    from public.rooms r where r.id = p_room;
  if not s.playing or s.held = v_wait then return s; end if;
  v_now := private.playhead(s);
  -- Rewind to where the slower screen actually stopped, within reason.
  if v_wait and p_position between v_now - 15 and v_now then v_now := p_position; end if;
  update public.playback_state set held = v_wait, position = v_now,
    effective_at = clock_timestamp() + case when v_wait then interval '0' else interval '350 milliseconds' end,
    version = version + 1, updated_by = auth.uid(), updated_at = clock_timestamp()
    where room_id = p_room returning * into s;
  return s;
end $$;
revoke execute on function private.settle_hold(uuid, double precision) from public, authenticated;

create function public.report_buffering(p_room uuid, p_source uuid, p_buffering boolean,
  p_position double precision default null) returns public.playback_state
language plpgsql security definer set search_path = '' as $$
declare s public.playback_state;
begin
  if not private.is_member(p_room) then raise exception 'not_a_member'; end if;
  -- Take the playhead lock first so every caller locks in the same order.
  select * into s from public.playback_state where room_id = p_room for update;
  if s.source_id is distinct from p_source then return s; end if;
  update public.room_members set buffering = p_buffering
    where room_id = p_room and user_id = auth.uid() and buffering <> p_buffering;
  return private.settle_hold(p_room, p_position);
end $$;

-- "Don't wait": used when the other person has left, or by choice.
create function public.stop_waiting(p_room uuid) returns public.playback_state
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member(p_room) then raise exception 'not_a_member'; end if;
  perform 1 from public.playback_state where room_id = p_room for update;
  update public.room_members set buffering = false where room_id = p_room and buffering and user_id <> auth.uid();
  return private.settle_hold(p_room, null);
end $$;

create function public.save_progress(p_room uuid, p_source uuid, p_position double precision,
  p_duration double precision, p_together boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member(p_room) or not private.can_use_source(p_room, p_source) then
    raise exception 'not_a_member'; end if;
  insert into public.watch_history as h (room_id, source_id, position, duration, completed, together)
    values (p_room, p_source, greatest(0, p_position), p_duration,
      p_duration > 0 and p_position >= p_duration * 0.95, p_together)
  on conflict (room_id, source_id) do update set position = excluded.position,
    duration = coalesce(excluded.duration, h.duration), completed = excluded.completed,
    together = h.together or excluded.together, last_watched_at = now();
end $$;

-- Worker only.
create function public.claim_transcode_job() returns setof public.transcode_jobs
language sql volatile security definer set search_path = '' as $$
  update public.transcode_jobs set status = 'running', claimed_at = now(), attempts = attempts + 1
  where id = (select id from public.transcode_jobs
    where attempts < 3 and (status = 'queued' or (status = 'running' and claimed_at < now() - interval '6 hours'))
    order by created_at limit 1 for update skip locked)
  returning *;
$$;

do $$ declare f text; begin
  foreach f in array array['create_room(text)','peek_invite(text)','join_room(text)','rotate_invite(uuid)',
    'remove_partner(uuid)','server_now()','set_playback(uuid,text,uuid,double precision)',
    'report_buffering(uuid,uuid,boolean,double precision)','stop_waiting(uuid)',
    'save_progress(uuid,uuid,double precision,double precision,boolean)','claim_transcode_job()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
    if f <> 'claim_transcode_job()' then
      execute format('grant execute on function public.%s to authenticated', f);
    end if;
  end loop;
end $$;
grant execute on function public.peek_invite(text) to anon;

-- ───────────────────────── realtime fan-out ─────────────────────────

create function private.push_playback() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(to_jsonb(new), 'playback', 'room:' || new.room_id, true);
  return null;
end $$;
create trigger push_playback after update on public.playback_state
  for each row when (old.version is distinct from new.version) execute function private.push_playback();

create function private.push_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(to_jsonb(new), 'message', 'room:' || new.room_id, true);
  return null;
end $$;
create trigger push_message after insert on public.messages
  for each row execute function private.push_message();

-- Everything else just says "this list changed"; clients refetch that one list.
create function private.push_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_row jsonb := to_jsonb(coalesce(new, old)); v_room text;
begin
  v_room := case when tg_table_name = 'rooms' then v_row->>'id' else v_row->>'room_id' end;
  if v_room is not null then
    perform realtime.send(jsonb_build_object('table', tg_table_name), 'changed', 'room:' || v_room, true);
  end if;
  return null;
end $$;
create trigger push_changed after insert or delete on public.watchlist for each row execute function private.push_changed();
create trigger push_changed after insert or delete on public.movie_nights for each row execute function private.push_changed();
create trigger push_changed after insert or update or delete on public.media_sources for each row execute function private.push_changed();
create trigger push_changed after insert or delete on public.subtitle_tracks for each row execute function private.push_changed();
create trigger push_changed after insert or delete on public.room_members for each row execute function private.push_changed();
create trigger push_changed after update of name, pause_on_buffer on public.rooms for each row execute function private.push_changed();

create function private.push_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  for r in select room_id from public.room_members where user_id = new.id loop
    perform realtime.send(jsonb_build_object('table', 'room_members'), 'changed', 'room:' || r, true);
  end loop;
  return null;
end $$;
create trigger push_profile after update on public.profiles for each row execute function private.push_profile();

-- Switching "pause for both" off releases anyone who is currently being held.
create function private.release_on_setting() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.settle_hold(new.id, null);
  return null;
end $$;
create trigger release_on_setting after update of pause_on_buffer on public.rooms
  for each row when (old.pause_on_buffer is distinct from new.pause_on_buffer)
  execute function private.release_on_setting();

-- Private bucket for uploaded and transcoded files. It has no user policies on purpose:
-- only the server signs URLs, after checking room membership.
insert into storage.buckets (id, name, public) values ('media', 'media', false) on conflict do nothing;
