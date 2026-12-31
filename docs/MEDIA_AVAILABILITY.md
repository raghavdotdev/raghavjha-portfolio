# Media identifiers and available sources

The existing TMDB detail response includes a validated optional IMDb identifier for display or metadata matching; absent IMDb IDs are null. Availability uses the canonical TMDB ID together with media type, so a movie and TV series sharing a numeric ID cannot be confused.

Signed-in room members can request `GET /api/rooms/ROOM_UUID/available-sources?type=movie&tmdb=42`. It returns the identifier, an availability boolean, and metadata for up to 100 existing ready, rights-confirmed sources in the room or built-in library: ID, title, provider, format, scope, duration and known quality heights.

It does not return video URLs or storage references, add media or contact any third-party source service. Existing playback authorization still applies when a member selects a source. A ready record is not a guarantee that a remote server is reachable at this moment.

Run `npm test -- tests/unit/media-identifiers.test.ts` for identifier and availability filtering tests.
