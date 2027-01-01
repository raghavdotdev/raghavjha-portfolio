-- Member discovery needs only the IDs of already registered providers.
-- Configuration, credentials, and all writes remain server/operator or admin-only.
drop policy "admins see room add-ons" on public.room_addons;
create policy "members see room add-ons" on public.room_addons for select to authenticated
  using (private.is_member(room_id));
