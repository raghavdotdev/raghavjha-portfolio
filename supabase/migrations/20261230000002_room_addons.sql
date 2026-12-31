-- Room selection stores only server-approved add-on IDs, not URLs or credentials.
create table public.room_addons (
  room_id uuid not null references public.rooms(id) on delete cascade,
  addon_id text not null check (addon_id ~ '^[a-z0-9-]{1,60}$'),
  created_at timestamptz not null default now(),
  primary key (room_id, addon_id)
);
alter table public.room_addons enable row level security;
revoke all on public.room_addons from anon, authenticated;
grant select, insert, delete on public.room_addons to authenticated;
grant all on public.room_addons to service_role;
create policy "admins see room add-ons" on public.room_addons for select to authenticated
  using (private.is_admin() and private.is_member(room_id));
create policy "admins add room add-ons" on public.room_addons for insert to authenticated
  with check (private.is_admin() and private.is_member(room_id));
create policy "admins remove room add-ons" on public.room_addons for delete to authenticated
  using (private.is_admin() and private.is_member(room_id));
