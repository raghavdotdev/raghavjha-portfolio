# What Afterhours can play

TMDB describes films. It does not supply them. A title is playable only when your room has a source for it; otherwise it says "Catalogue only" and shows which services carry it in each country.

| Source | How to add it | Notes |
| --- | --- | --- |
| Built-in library | Already there | Public-domain and openly licensed films, plus the Sync Reel |
| Internet Archive | Add a film → paste the archive.org page | Check the licence on the item. Speed varies. |
| Video link | Add a film → paste an MP4 or `.m3u8` address | The host must allow playback from other sites (CORS) for HLS |
| We both have the file | Each of you picks your own copy | Nothing is uploaded and no video data is used. Best for a DVD or download you both own. |
| Upload a file | Add a film → choose the file | Private to your room. Needs storage; conversion needs the worker. |
| Streaming service | Set on the server, below | For services that license you direct HLS or MP4 access |

Everyone who adds a film confirms they have the right to share it. That is a record, not a legal check. Public-domain status also differs by country: a film can be free in the US and still protected in India.

## Netflix, Prime Video, Hotstar and similar

These cannot be played inside Afterhours. They encrypt their films (DRM) and offer no public way for other sites to play them. Afterhours does not work around that. If you both subscribe, use the service's own app for the film and Afterhours for the call and chat.

## Connecting a licensed service

Set `STREAM_PROVIDERS` on the server to a JSON array on one line:

```json
[{"id":"filmclub","name":"Film Club","kind":"hls","url":"https://cdn.example.com/{ref}/master.m3u8?exp={expires}&sig={token}","secretEnv":"FILMCLUB_KEY","ttlSeconds":21600}]
```

| Field | Meaning |
| --- | --- |
| `id` | Lowercase letters, numbers and dashes |
| `kind` | `hls` or `mp4` |
| `url` | Must start with `https://`. `{ref}` is the ID you type when adding a film, `{expires}` a Unix time, `{token}` the signature |
| `secretEnv` | Optional. Name of another server variable holding the signing key |
| `ttlSeconds` | How long a link lasts. At least 60; default 6 hours |

The signature is the hex HMAC-SHA256 of `{ref}` followed directly by `{expires}`. The key stays on the server.

If a service signs links differently or needs an API call, add a function to `resolvers` in `src/lib/providers.ts`. A wholly new kind of source also needs its name added to the `Source` type and to the `provider` check in the database. The player and sync code do not change.

## Converting a file yourself

```bash
node media/transcode.mjs film.mkv out/film
```

This makes 240p to 1080p, never larger than the original, with all audio tracks and any text subtitles. Picture-based subtitles (most Blu-ray and DVD ones) are not converted; add an `.srt` or `.vtt` on the film's page.

| Quality | Two-hour film, about |
| --- | --- |
| 240p | 230 MB |
| 360p | 400 MB |
| 480p | 730 MB |
| 720p | 1.5 GB |
| 1080p | 2.9 GB |

These apply to files converted here. Films from other hosts are often larger; the film page shows an estimate for each one.
