-- The private importer runs with the service role and never accepts requests from the public web app.
-- Check the destination before a download and again atomically when queuing the conversion.
create function public.check_torrent_import_room(p_room uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_owner uuid;
begin
  select r.owner_id into v_owner
  from public.rooms r
  join auth.users u on u.id = r.owner_id
  join public.admins a on a.email = lower(u.email)
  where r.id = p_room and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false);
  if v_owner is null then raise exception 'destination room must belong to a confirmed administrator'; end if;
  return v_owner;
end;
$$;
revoke execute on function public.check_torrent_import_room(uuid) from public, anon, authenticated;
grant execute on function public.check_torrent_import_room(uuid) to service_role;

create function public.queue_torrent_import(p_id uuid, p_room uuid, p_title text, p_license text,
  p_ext text, p_duration double precision, p_tmdb int default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_key text;
begin
  v_owner := public.check_torrent_import_room(p_room);
  if p_id is null or p_title is null or char_length(trim(p_title)) not between 1 and 200
    or p_license is null or char_length(trim(p_license)) not between 1 and 200
    or p_ext is null or p_ext not in ('mp4','mkv','mov','webm','avi','m4v','mpg','mpeg','ts')
    or p_duration is null or p_duration <= 0 or p_duration > 86400
    or (p_tmdb is not null and p_tmdb <= 0) then
    raise exception 'invalid torrent import';
  end if;
  v_key := 'rooms/' || p_room::text || '/' || p_id::text || '/original.' || p_ext;
  insert into public.media_sources (id, room_id, title, provider, kind, ref, status, uploaded_by,
    rights_confirmed, license, attribution, duration_s, tmdb_id, media_type)
  values (p_id, p_room, trim(p_title), 'storage', 'mp4', v_key, 'processing', v_owner,
    true, trim(p_license), 'Imported privately from an administrator-provided torrent.', p_duration,
    p_tmdb, case when p_tmdb is not null then 'movie' else null end);
  insert into public.transcode_jobs (source_id, room_id, input_key) values (p_id, p_room, v_key);
  return p_id;
end;
$$;
revoke execute on function public.queue_torrent_import(uuid,uuid,text,text,text,double precision,int) from public, anon, authenticated;
grant execute on function public.queue_torrent_import(uuid,uuid,text,text,text,double precision,int) to service_role;
