# Private progressive streaming and website integration

The dedicated local streaming backend is separate from Next.js/Vercel and does not use the service-role or storage keys. It only accepts the three pinned reviewed catalogue IDs from `media/torrent/catalog.mjs`. It does not accept arbitrary URLs, magnets, add-on results or user-supplied filenames.

## What's implemented

- On-demand shared torrent session per catalogue ID; at most two sessions and eight concurrent readers per session.
- Exact single video selection and a 2 GB total torrent-size limit per session. A multi-video reviewed edition can pin an exact path and length in its catalogue entry; no current edition has a verified multi-file pin. Ambiguous or mismatched files fail closed.
- Progressive byte streaming through WebTorrent's file reader (which requests needed pieces), HTTP GET/HEAD, 206/416 range responses, and seeking via range requests. Readers close on disconnect.
- A conservative, bounded FFprobe check for H.264/AAC MP4 with usable early metadata. An opt-in FFmpeg conversion path accepts supported sequential MP4/MOV/MKV/WebM inputs, publishing adaptive 240p/360p HLS EVENT segments during download; non-streamable inputs still need the private import workflow.
- Metadata/read timeouts, retryable failures, idle eviction, two-hour session lifetime, temporary piece-store deletion and shutdown cleanup. Disk overhead and network usage still need OS-level quotas.
- Bearer authentication and loopback-only binding. No Supabase credentials are needed or forwarded. No public endpoint.

## Local setup (operator only)

Requires Node 22+, FFmpeg/FFprobe and the existing torrent dependencies. Review the narrow tracker IP dependency replacement in [TORRENT_IMPORT.md](TORRENT_IMPORT.md). Keep the prototype private and firewall it away from sensitive internal services.

```bash
npm --prefix media/torrent ci
npm --prefix media/torrent test
```

Set `AFTERHOURS_STREAM_SECRET` to a random private secret (at least 32 characters) in a private environment, then run on a trusted isolated operator computer:

```bash
node media/torrent/stream-server.mjs --confirm-rights
```

The server listens at `127.0.0.1:8788` (override with `AFTERHOURS_STREAM_PORT`). The operator's HTTP client can request the reviewed `/video/sintel` resource with its private Authorization bearer header and optional Range header. This may download and upload to peers. Do not pass the bearer key to browsers, put it in a URL or expose the port through a tunnel.

## Connect to the After Hours player for private testing

The new provider and migration connect the fixed reviewed catalogue to the regular room player. The existing download-and-convert queue remains unchanged. The UI is disabled by default and on Vercel; use a self-hosted Next.js test instance on the same machine as the worker.

1. Apply the reviewed progressive playback migration after the torrent-requests migration to a **local test database**. The migration adds the restricted `reviewed_torrent` source type, the administrator-owner-only `add_reviewed_stream` RPC, and restrictive policies against forged/edited rows.
2. Configure the existing Next.js instance for that database (see DEPLOYMENT.md). In its private environment set `AFTERHOURS_PROGRESSIVE_ENABLED=1`, `AFTERHOURS_STREAM_PORT=8788`, and `AFTERHOURS_STREAM_SECRET` to the same random secret used by the worker. No `NEXT_PUBLIC_` variable is needed. Start the worker with only the streaming variables, not database/storage credentials.
3. As a confirmed room-owner administrator, go to **Add a film → Torrent library**. Confirm rights, choose **Add progressive source** for a reviewed title, then **Watch progressively**. The regular film page and existing synchronized player handle playback, seek, pause and buffering. Room partners can use the same source once it is added. The alternative import button still queues download and conversion for adaptive quality.

The source row stores a reviewed catalogue ID, not a magnet. The player resolves it to a same-origin `/api/reviewed-stream/<source-id>` path. Every GET/HEAD request checks Supabase row-level room authorization and source rights and forwards only a single byte range to the fixed loopback worker. Worker credentials, torrent references and arbitrary URLs are not exposed. Successful responses stream bytes rather than buffering a whole file.

A progressive source is selectable before its peer availability is known; it is not an availability guarantee. The worker conservatively accepts direct-play H.264/AAC MP4s with readable early metadata. With `AFTERHOURS_LIVE_TRANSCODE=1` on both Next.js and the worker, the player instead receives a same-origin HLS EVENT playlist when a supported input needs conversion. Conversion uses a pipe with network protocols disabled, at most 360p, H.264/AAC, and four-second target segments. Each playlist and segment passes room authorization. An EVENT playlist only permits seeking through already-published segments; clients cannot seek into unconverted future content. The synchronized player distinguishes the growing playlist edge from the actual end of the film and avoids marking an unfinished conversion complete. The master playlist advertises two aligned 240p/360p renditions for adaptive playback. Both renditions consume the shared output quota. The worker limits duration, sessions, subprocess threads and output size (monitored rather than a hard disk quota). If conversion fails or an input requires random access, use the existing import and conversion flow. Direct playback uses original quality and has no reliable data-use estimate.

## Deployment status and safety

This is intentionally private test infrastructure, not a production rollout. The public Vercel site cannot reach a worker on another machine's loopback. The previously flagged tracker advisory is addressed by eliminating the vulnerable npm package, using a minimal pinned local formatter. A clean audit is not a security guarantee. Do not expose the worker port or route public traffic to this self-hosted test until isolation, rate limits and filesystem/network quotas are reviewed, and authenticated end-to-end playback and full database policy tests have passed. See [the private deployment checklist](../deploy/streaming/README.md). Public peer verification and real two-client tests remain pending. TV season/episode metadata and verified IMDb episode IDs are available in the authenticated catalogue. After the episode identity migration, users can add an exact authorized episode via the existing direct-video, private storage, local-copy or configured-provider flow; the episode picker matches both season and episode, never a generic series source. No new external catalogue or torrent provider is enabled.

## Indexed on-demand seeking

With `AFTERHOURS_SEEKABLE_HLS=1` on the worker (alongside live transcoding), a bounded metadata and tail-index probe may enable a virtual HLS VOD timeline. Each four-second segment is independently transcoded on demand from an exact range of the reviewed file, and each quality shares the timeline. The input is a random-token, ephemeral loopback-only HTTP range bridge; no input URL, file path or encoder arguments come from a browser. Two concurrent encodes per session, bounded subprocess output, a 32 MB LRU cache, hard timeouts, and session cleanup bound resource use. Independently encoded segment boundaries are explicitly discontinuous. If an index probe fails, conversion falls back to the sequential EVENT path; unsupported inputs still require private import. Seeking depends on peer availability and a usable index, and client switching/seek behavior must be verified before production rollout.

The tests use only generated silent local clips, in-memory bytes and a loopback-only seeder; they do not verify public swarm availability or live browser behavior.

## Approved provider handoff

The registered add-on's **Prepare and play together** action checks the exact existing room source and calls the worker's private playback handshake for a matching reviewed catalogue ID. A session reports its independently selected file index and mode; metadata pins are validated against the actual descriptor and a provider-declared index is checked for equality only after selection. The pool reuses the same catalogue session for the subsequent synchronized media requests. Unsupported codecs or unavailable peers produce explicit errors rather than silently assuming direct MP4. See [provider integration](STREMIO_PROTOCOL.md).

## Runtime licensed editions

In addition to the legacy built-in open films, the private streaming service now supports
operator-reviewed editions without changing application code or rebuilding the worker.
There is no remote provider ingestion: an independent authorization review must verify
rights to stream **and distribute all torrent data to peers**, the exact v1 torrent
edition, media identity and selected file. The trusted operator writes a local JSON
registry and sets `AFTERHOURS_LICENSED_EDITIONS_FILE` on the private web and streaming
worker hosts. Do not give room users or external add-ons write access to this file.
The registry is reread for each lookup; malformed or missing files deny all extra
editions. Replace the file atomically instead of editing it in place.

Each grant contains the reviewed title, year, license, attribution, explicit rights
confirmation, media identity (movie or series with exact season/episode), and exact
file path, byte length and index. An optional independently verified TMDB ID links
the source to normal discovery. The operator's grant identifies the reviewed torrent,
without trusting any provider-returned pointers. The opaque edition ID is derived
from the exact identity and pinned file; a changed edition cannot silently reuse an
old source. No arbitrary tracker, magnet or source URL is supplied to the worker.

After applying the new migration, the operator can inspect metadata-only records
with `node media/torrent/list-licensed-editions.mjs` under the configured environment.
The output contains no peer descriptors and marks new entries inactive. To publish a specifically reviewed grant without hand-writing SQL, the operator can use `node --env-file=.env.operator media/torrent/publish-licensed-edition.mjs --edition <reviewed-edition-id> --confirm-publish`. This upserts only that grant's metadata and requires a verified TMDB identity, the local registry file and an operator database credential; do not share that credential with the peer worker. The command does not approve provider candidates or obtain torrents. Refresh provider discovery after publication. Only the
database operator can publish independently verified records in
`licensed_stream_editions`. Room administrators can then add those published
editions from the existing Torrent library, confirming rights as before. The
existing room-access and worker bearer-token checks still apply. The browser never
receives a torrent hash or descriptor. No new titles are enabled by default.

To revoke access, remove the grant from the local registry on both hosts and
deactivate the corresponding database entry; future worker and web playback requests independently fail closed.
Existing in-flight reads can persist until disconnected or the session expires;
stop the worker if immediate termination is necessary. The original three titles
and reviewed import queue are unchanged; added editions use progressive playback,
not the legacy import queue. The service remains bounded by the existing session,
file size, reader and conversion limits. Real peer availability, DB policy tests,
and two-device playback still need verification on the private deployment.
