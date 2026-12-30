# Afterhours

A private cinema for two people in different places. One of you presses play and it plays for both, at the same second.

- **She only opens a link.** An invited person types a name and is in. No password, no app.
- **Real sync.** Play, pause, seek and film choice are shared. Small drift is corrected by nudging playback speed; large drift by a seek.
- **Gentle on mobile data.** Low-data mode starts at 360p, estimates before you start, counts as you watch, and warns against a budget.
- **Honest catalogue.** TMDB titles are labelled "Catalogue only" unless there is an authorized copy to play.
- Chat, reactions, voice (video optional and off by default), a shared watchlist, a random picker, and date planning across time zones.

## Run it on your computer

You need Node.js 22 or newer and Docker Desktop (running). The film converter also needs FFmpeg.

Install the packages:

```bash
npm install
```

Start the local database, sign-in and file storage. The first run downloads several images.

```bash
npx supabase start -x studio,imgproxy,edge-runtime,logflare,vector,postgres-meta,supavisor
```

Create your settings file:

```bash
cp .env.example .env.local
```

Print the local values to put in it:

```bash
npx supabase status -o env
```

| `.env.local` | Value from the command above |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `API_URL` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `PUBLISHABLE_KEY` |
| `S3_ENDPOINT` | `STORAGE_S3_URL` |
| `S3_REGION` | `S3_PROTOCOL_REGION` |
| `S3_ACCESS_KEY_ID` | `S3_PROTOCOL_ACCESS_KEY_ID` |
| `S3_SECRET_ACCESS_KEY` | `S3_PROTOCOL_ACCESS_KEY_SECRET` |
| `SUPABASE_SECRET_KEY` | `SECRET_KEY` (used by the converter only) |

Add a `TMDB_READ_TOKEN` to browse and search the wider catalogue. It is free: themoviedb.org → Settings → API. The built-in library works without it.

Start the app, then open http://localhost:3000:

```bash
npm run dev
```

To try both seats on one computer, create an account and a room in a normal window, copy the invitation link, and open it in a private window or another browser. "Sync Reel" is a bundled test film with a running counter and a beep each second.

To convert uploaded films, keep this running in a second terminal:

```bash
npm run worker
```

Emails sent locally, such as password resets, appear at http://127.0.0.1:54324.

## Put it online

Follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). It covers Supabase, Vercel, storage, voice, the converter, limits and costs.
For what can be played and how to connect a service, see [docs/STREAMING_SOURCES.md](docs/STREAMING_SOURCES.md).

## Tests

The database tests and browser tests need the local Supabase running. Browser tests use your installed Google Chrome and a production build.

| Command | Checks |
| --- | --- |
| `npm run typecheck` and `npm run lint` | Types and style |
| `npm test` | Sync maths, quality choice, subtitles, and database access rules |
| `npm run build`, then `npm run test:e2e` | Two separate browsers: sync, buffering, reconnection, seats, chat, upload and conversion, phone layout, calls |

`SKIP_REMOTE=1 npm run test:e2e` skips the two films streamed from the internet. The password-reset test is skipped unless the app is also running on port 3000 (`npm start`). Call tests use generated sound and picture instead of a real microphone and camera.

## How it fits together

```
Browser A ─┐                                   ┌─ Browser B
           ├─ commands ─► Supabase Postgres ─► realtime ─┤
           │              (one shared playhead)          │
           ├─ film ◄──── Archive / storage / provider ──►┤
           └─ voice ◄──────── WebRTC, direct ───────────►┘
```

The film never travels between the two of you. Each browser streams it from the source.

**Sync.** Postgres holds one playhead per room: film, playing or paused, position, the time that applied, and a version. Commands go through database functions that check membership and stamp server time. Changes go out on a private channel. Each browser measures its clock against the server and follows the newest version, so a refresh, a dropped connection or a late message all recover the same way.

**Access.** Row level security covers every table and the realtime channel. A room has two seats, enforced under a lock. The web app never holds the Supabase secret key; only the converter does. Uploaded files are private, and each video segment gets its own expiring link.

| Path | What is there |
| --- | --- |
| `supabase/migrations` | Tables, access rules, sync functions, built-in library |
| `src/lib/sync.ts`, `use-watch.ts` | Sync maths and the live player link |
| `src/lib/player.ts`, `quality.ts`, `data-usage.ts` | HLS/MP4 player, quality choice, data meter |
| `src/lib/providers.ts` | One resolver per kind of film source |
| `src/lib/voice.ts` | WebRTC calls |
| `src/components/theater.tsx` | The watching screen |
| `media/` | FFmpeg conversion and the worker |

### Optional private torrent import

Administrators can import an authorized torrent or magnet on a private operator machine, queue conversion into HLS, and watch the resulting movie using the existing room player. See [the torrent import setup](docs/TORRENT_IMPORT.md). The website does not search torrent indexes or accept public torrent jobs.
