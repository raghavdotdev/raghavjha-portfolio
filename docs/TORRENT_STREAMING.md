# Private progressive streaming prototype

The dedicated local streaming backend is separate from Next.js/Vercel and does not use the service-role or storage keys. It only accepts the three pinned reviewed catalogue IDs from `media/torrent/catalog.mjs`. It does not accept arbitrary URLs, magnets, add-on results or user-supplied filenames.

## What's implemented

- On-demand shared torrent session per catalogue ID; at most two sessions and eight concurrent readers per session.
- Exact single video selection and a 2 GB total torrent-size limit per session. Ambiguous multi-video releases require the existing operator import flow.
- Progressive byte streaming through WebTorrent's file reader (which requests needed pieces), HTTP GET/HEAD, 206/416 range responses, and seeking via range requests. Readers close on disconnect.
- A conservative, bounded FFprobe check for H.264/AAC MP4 with usable early metadata. Other formats, unsupported codecs and failed probes use the existing private download/convert workflow instead; no live FFmpeg transcoder yet.
- Metadata/read timeouts, retryable failures, idle eviction, two-hour session lifetime, temporary piece-store deletion and shutdown cleanup. Disk overhead and network usage still need OS-level quotas.
- Bearer authentication and loopback-only binding. No Supabase credentials are needed or forwarded. No public endpoint.

## Local setup (operator only)

Requires Node 22+, FFmpeg/FFprobe and the existing torrent dependencies. Review the existing dependency advisory in [TORRENT_IMPORT.md](TORRENT_IMPORT.md). Keep the prototype private and firewall it away from sensitive internal services.

```bash
npm --prefix media/torrent ci
node --test media/torrent/stream-core.test.mjs media/torrent/stream-probe.test.mjs
```

Set `AFTERHOURS_STREAM_SECRET` to a random private secret (at least 32 characters) in a private environment, then run on a trusted isolated operator computer:

```bash
node media/torrent/stream-server.mjs --confirm-rights
```

The server listens at `127.0.0.1:8788` (override with `AFTERHOURS_STREAM_PORT`). The operator's HTTP client can request the reviewed `/video/sintel` resource with its private Authorization bearer header and optional Range header. This may download and upload to peers. Do not pass the bearer key to browsers, put it in a URL or expose the port through a tunnel.

## Remaining website integration

This is a backend prototype, not a live browser playback feature. The website currently has the existing direct-video/converted HLS paths; PR #6, if merged, adds the reviewed catalogue request queue. Neither is replaced by this service. A production gateway must authenticate room membership and source authorization against the database for each request, enforce quotas, and forward byte ranges privately. Only after dependency security review and isolated end-to-end testing should it connect to the existing After Hours player. Real-time transcoding, adaptive bitrate from incomplete media, episode lookup, deployment and public peer verification are not implemented by this change.

The tests use generated in-memory bytes, generated silent local video and loopback HTTP only. It does not validate real swarm throughput or browser codec behavior.
