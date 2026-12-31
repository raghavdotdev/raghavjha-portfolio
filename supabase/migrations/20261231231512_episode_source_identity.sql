-- Episode coordinates are metadata on an already authorized room source, not permission
-- to discover or obtain a video. Existing sources retain their series/film identity.
alter table public.media_sources
  add column season_number integer,
  add column episode_number integer,
  add constraint media_sources_episode_identity check (
    (season_number is null and episode_number is null)
    or (
      season_number is not null and episode_number is not null
      and season_number between 0 and 9999 and episode_number between 1 and 9999
      and tmdb_id is not null and tmdb_id > 0
      and media_type is not null and media_type = 'tv'
      and room_id is not null and rights_confirmed
      and provider in ('direct','archive','storage','local','configured')
    )
  );
-- Existing member-only INSERT policy, rights checks, and restrictive managed/reviewed
-- source policies remain in force. No broad UPDATE/SELECT grants are introduced.
grant insert (season_number, episode_number) on public.media_sources to authenticated;
create index media_sources_episode_lookup on public.media_sources(tmdb_id, season_number, episode_number, room_id)
  where season_number is not null;
