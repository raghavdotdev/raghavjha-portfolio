# Private streaming deployment checklist

This service is **not** for a Vercel serverless function or a public torrent endpoint.
It starts the reviewed-catalogue worker on 127.0.0.1. The same-host Next.js process
must be the only authorized gateway. Use an isolated Linux test host with Node 22+,
FFmpeg, at least 6 GB available worker disk, and an operator-reviewed firewall;
do not put the peer worker alongside sensitive internal services.

1. Review `docs/TORRENT_STREAMING.md`, the dependency replacement tests, and
   the pinned catalogue rights. Install the project in `/opt/afterhours` as a
   read-only deployment tree (Node and FFmpeg must be visible to the service).
2. Install the lockfile dependencies with `npm ci` and
   `npm --prefix media/torrent ci`. Run the unit, worker and local Supabase
   database tests before accepting traffic.
3. Review and apply the progressive-playback and episode-source SQL migrations on a
   test Supabase project first. Never give Supabase/S3 secrets to the peer worker.
4. Copy `stream.env.example` to `/etc/afterhours/stream.env` as a root-only
   file (0600) and set a fresh random worker secret (e.g. 32 random bytes,
   hexadecimal). Keep experimental live conversion disabled until direct
   playback passes. The service runs with a dynamic unprivileged identity and
   a private state directory; install an OS disk quota because application
   monitoring is not a hard byte quota. The systemd address rules are
   defense-in-depth; block worker-initiated traffic to internal services using
   the isolated host's firewall, including loopback services other than the
   worker itself. Verify DNS and egress policy with the operator.
5. Only after the operator verifies rights to share/upload the reviewed media,
   install the provided systemd unit and start it. Example administrative commands:
   `sudo install -m 0644 deploy/streaming/afterhours-stream.service /etc/systemd/system/`
   then `sudo systemctl daemon-reload`, `sudo systemctl start afterhours-stream`.
   Check `sudo systemctl status afterhours-stream` and the unit journal.
6. Run the same-host Next.js instance with the same port and secret in its
   server-only environment, plus `AFTERHOURS_PROGRESSIVE_ENABLED=1`. Do not
   use the service-role key in this web app. Start privately and verify two
   room members can play, pause, seek and recover, and a stranger cannot
   access MP4, the HLS playlist, or any segment. Never open port 8788 to the internet.
7. Set `AFTERHOURS_LIVE_TRANSCODE=1` in **both** private environments and
   restart only after direct playback passes. Converted streams use 240p/360p HLS EVENT playlists. Only already-published segments are seekable in EVENT mode.
8. On the isolated worker only, optionally set `AFTERHOURS_SEEKABLE_HLS=1` and restart. Indexed containers with a successful bounded probe expose an on-demand VOD timeline. Verify out-of-order seeking and quality switching on two browsers; a failed index probe falls back to EVENT mode. Allow only the worker’s ephemeral, token-protected loopback input bridge in addition to the fixed gateway. No public listener is required.

A production host, TLS ingress, firewall configuration, actual database migration,
and live two-client test are environment-specific and have not been provisioned
by these files. Keep the existing Vercel deployment unchanged.
