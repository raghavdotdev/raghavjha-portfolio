-- Only fixed catalogue IDs enter this queue. No magnet or URL is accepted.
create table public.torrent_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  catalog_id text not null check (catalog_id in ('big-buck-bunny','sintel','tears-of-steel')),
  requested_by uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','importing','submitted','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index torrent_requests_active on public.torrent_requests(room_id, catalog_id)
  where status in ('queued','importing','submitted');
create index torrent_requests_queue on public.torrent_requests(created_at) where status = 'queued';
alter table public.torrent_requests enable row level security;
revoke all on public.torrent_requests from anon, authenticated;
grant select on public.torrent_requests to authenticated;
grant select, update on public.torrent_requests to service_role;
create policy torrent_requests_owner_read on public.torrent_requests for select to authenticated
using (requested_by = (select auth.uid()) and (select private.is_admin())
  and exists (select 1 from public.rooms r where r.id = room_id and r.owner_id = (select auth.uid())));

create function public.request_catalog_torrent(p_room uuid, p_catalog text, p_rights boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_id uuid;
begin
  if p_rights is distinct from true or p_catalog is null or p_catalog not in ('big-buck-bunny','sintel','tears-of-steel') then
    raise exception 'Select a reviewed title and confirm rights.';
  end if;
  v_owner := public.check_torrent_import_room(p_room);
  if auth.uid() is distinct from v_owner then raise exception 'Only the confirmed room administrator can request imports.'; end if;
  -- Serialize requests for this room, including repeated clicks.
  perform 1 from public.rooms where id = p_room for update;
  select id into v_id from public.torrent_requests where room_id = p_room and catalog_id = p_catalog
    and status in ('queued','importing','submitted');
  if v_id is not null then return v_id; end if;
  insert into public.torrent_requests(room_id,catalog_id,requested_by) values (p_room,p_catalog,v_owner) returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.request_catalog_torrent(uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.request_catalog_torrent(uuid,text,boolean) to authenticated;

create function public.claim_catalog_torrent()
returns setof public.torrent_requests language sql security definer set search_path = '' as $$
  update public.torrent_requests q set status = 'importing', updated_at = now()
  where q.id = (
    select r.id from public.torrent_requests r
    join public.rooms room on room.id = r.room_id and room.owner_id = r.requested_by
    join auth.users u on u.id = room.owner_id
    join public.admins a on a.email = lower(u.email)
    where r.status = 'queued' and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
    order by r.created_at for update of r skip locked limit 1
  ) returning q.*;
$$;
revoke execute on function public.claim_catalog_torrent() from public, anon, authenticated;
grant execute on function public.claim_catalog_torrent() to service_role;
