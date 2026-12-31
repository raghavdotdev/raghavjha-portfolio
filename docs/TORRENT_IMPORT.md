# Private torrent-to-HLS import

This optional local operator tool imports a video that you have permission to obtain, share in both locations, and upload to peers. It accepts a BitTorrent v1 magnet or a local .torrent descriptor; a small reviewed catalogue of open movies is included. No unrestricted torrent index or commercial movie search is included. It does not need a public playback server and never exposes torrent links to viewers.

## Architecture

1. An administrator runs the private importer on a computer with network access, Node 22+, FFmpeg/ffprobe and storage credentials. The importer checks the destination room belongs to a confirmed Afterhours administrator.
2. WebTorrent downloads the chosen video into a fresh temporary directory. A torrent with multiple video files requires an explicit filename. The total torrent size is capped (2 GB default, 5 GB maximum), and the download times out (45 minutes by default). No UPnP/NAT-PMP or web seeds are enabled. BitTorrent can expose the operator's IP and upload data to peers while downloading. This tool stops the client after the download.
3. The verified video is staged in the existing private S3-compatible bucket and an administrator-only SQL RPC atomically creates the room's media source plus a conversion job. The torrent address itself is not stored in the app.
4. The existing worker converts to HLS at available 240p–1080p qualities, uploads the playlist and segments to storage, and marks the film ready. The existing member-checked playback routes sign the video URLs. The other viewer uses the website like any other uploaded film; no BitTorrent software or credentials reach their phone.

This is **download, convert, then watch**, not live playback of an incomplete torrent. Availability and conversion time depend on peers, CPU, and storage. The operator must verify their rights, the exact movie edition and language, and that streaming and peer uploads are permitted. A magnet or torrent file is not proof of rights.

## Setup (one time)

- Apply the new `20261230000001_torrent_import.sql` Supabase migration using the established local/hosted migration workflow, after reviewing it. The two import functions are granted only to the service role. No public API accepts magnets.
- The room owner must already be a confirmed administrator. See the administrator setup in STREAMING_SOURCES.md.
- Configure private S3-compatible storage and the conversion worker per DEPLOYMENT.md.
- The operator's local `.env.worker` (never commit this) needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, plus S3_BUCKET and S3_REGION if non-default.
- From the project root:

```bash
npm ci
npm --prefix media/torrent ci
```

FFmpeg must be installed on the operator and converter machines. Do not run the importer on Vercel or expose the service-role key in a browser.

## Find a movie from the reviewed catalogue

The built-in catalogue lists three open films from [WebTorrent's published free torrents](https://webtorrent.io/free-torrents): Big Buck Bunny, Sintel and Tears of Steel. Each entry includes the filmmaker's licence page and a pinned BitTorrent v1 infohash. Search is local and never queries unreviewed indexes. The original credits must be retained; this pipeline transcodes the full video without trimming. Availability still depends on peers and has not been tested against public swarms.

```bash
node media/torrent/import.mjs --list-catalog
node media/torrent/import.mjs --find "Sintel"
node --env-file=.env.worker media/torrent/import.mjs --room ROOM_UUID --catalog sintel --confirm-rights
```

The last command selects the reviewed edition, fills its title and attribution, and queues it for the same private HLS conversion workflow. An optional `--tmdb ID` associates it with a catalogue movie; verify the match yourself. `--confirm-rights` is still required. The private CLI also remains available independently of the browser request queue. New curated entries should be reviewed against an explicit rights-holder licence and exact published infohash before adding them; do not use the film title alone as evidence of rights.

## Import

Use a room UUID from your own Afterhours room URL. Provide your own verified torrent descriptor, or an authorized magnet via the `--magnet` flag instead of `--torrent`.

```bash
node --env-file=.env.worker media/torrent/import.mjs \\
  --room ROOM_UUID \\
  --title "My authorized video" \\
  --license "My own work or verified permission" \\
  --torrent /path/to/authorized-video.torrent \\
  --confirm-rights
```

Optional flags: `--file EXACT_VIDEO_NAME` for a multi-video torrent, `--tmdb MOVIE_ID` to associate the source with an existing catalogue title, `--max-mb 2000` and `--timeout-min 45`.

Leave the existing worker running in another terminal, or run it once when the file is queued:

```bash
node --env-file=.env.worker media/worker.mjs --once
```

Open the film in Afterhours once its status becomes Ready to play. Your partner can choose their own available quality independently. For a typical two-hour film encoded by the existing worker, 360p is around 400 MB of video/audio; actual bytes vary, and native browser HLS may choose a higher quality. Voice, buffering and other site traffic are additional.

## Testing and operations

```bash
npm --prefix media/torrent test
```

The tests generate a silent, original FFmpeg video, seed it only to a loopback peer, import it with both descriptor and magnet, compare the bytes, transcode to 240p/360p and decode both HLS outputs. No public swarm or production account is used by the tests. The database policy suite needs local Supabase with the migration applied.

Do not use a URL or tracker you don't trust. The worker uses network resources and the existing credentials; run it on a trusted operator computer, ideally isolated from sensitive data. Budget disk for the original, temporary torrent data, and converted outputs. Storage and bandwidth may incur charges; verify your plan.

If a download fails or has no peers, the room is not changed. If a queue request's result is uncertain, the importer reports the source ID and private input key rather than deleting an input that a worker may already be using. Check the database and storage before removing any orphaned object. The conversion worker's existing retry logic handles conversion failures.


## Security review status

The downloader runs in a separate child process with a small environment allowlist: it does not inherit the Supabase service role or storage credentials. This is not a complete filesystem or network sandbox. The previously reported GHSA-2p57-rm9w-gvfp affected the npm `ip` dependency. The pinned tracker version imports only an integer-to-IPv4 formatter; the lockfile now replaces that dependency with an intentionally narrow local implementation (no unsafe classification APIs). A clean installation and npm audit of this dependency tree report zero known advisories, and the test suite verifies the pinned version and actual module resolution. Re-review this replacement before changing tracker versions. This is not an assertion that the worker is safe for public exposure. The importer does not run a tracker server, does not expose an HTTP listener, and accepts no web requests. Keep this feature local, use only trusted authorized descriptors, firewall access to sensitive internal services, and review/update dependencies before exposing any service or deploying to a shared server.

## Website requests for reviewed films

Apply `20261231000001_torrent_requests.sql` after the existing torrent import migration. Once the website is deployed, confirmed administrators who own a room can use **Add a film → Torrent library** to request one of the three reviewed films. The database permits only fixed catalogue IDs, not URLs or magnets. A repeated request returns the same active ID. Other room members can watch through the normal player when conversion is complete.

On a trusted private operator computer with the existing worker environment, install the dependencies as above and run both processes in separate terminals:

```bash
node --env-file=.env.worker media/torrent/queue-worker.mjs
node --env-file=.env.worker media/worker.mjs
```

Use `--once` on either command to drain its current queue and exit. Running the torrent queue worker authorizes it to process the fixed, reviewed catalogue when an eligible room administrator confirms rights. Do not start it on Vercel or an internet-facing server. Keep the process private and isolated even with the narrow dependency replacement. No arbitrary third-party URLs or download requests are accepted. The page polls every five seconds: queued, importing, converting, ready, or failed. The conversion worker supplies the adaptive HLS qualities and the regular player handles synchronization. No incomplete torrent is played.

If an import process crashes or the database is unreachable at completion, the request may remain importing. Stop the worker, make sure no matching importer is running, and inspect the matching media source (the request ID is also the source ID) and private storage before changing a stuck request to failed or submitted. Do not automatically requeue an uncertain transfer. Failed imports may be retried in the UI; failed conversions follow the existing conversion workflow. A submitted request with a removed source remains reserved until an operator reviews it.

