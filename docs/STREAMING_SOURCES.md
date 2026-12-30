# What Afterhours can play

TMDB describes films. It does not supply them. A title is playable only when your room has a source for it; otherwise it says "Catalogue only" and shows which services carry it in each country.

| Source | How to add it | Notes |
| --- | --- | --- |
| Built-in library | Already there | Public-domain and openly licensed films, plus the Sync Reel |
| Linked by an administrator | Settings → Media sources | MP4 (one link per quality) or HLS, tied to a TMDB film. See below. |
| Internet Archive | Add a film → paste the archive.org page | Check the licence on the item. Speed varies. |
| Video link | Add a film → paste an MP4 or `.m3u8` address | The host must allow playback from other sites (CORS) for HLS |
| We both have the file | Each of you picks your own copy | Nothing is uploaded and no video data is used. Best for a DVD or download you both own. |
| Upload a file | Add a film → choose the file | Private to your room. Needs storage; conversion needs the worker. |
| Streaming service | Set on the server, below | For services that license you direct HLS or MP4 access |

Everyone who adds a film confirms they have the right to share it. That is a record, not a legal check. Public-domain status also differs by country: a film can be free in the US and still protected in India.

## Netflix, Prime Video, Hotstar and similar

These cannot be played inside Afterhours. They encrypt their films (DRM) and offer no public way for other sites to play them. Afterhours does not work around that. If you both subscribe, use the service's own app for the film and Afterhours for the call and chat.

## The source manager (administrators only)

Settings → Media sources ties a TMDB film to a video you may stream, without touching the code. The film then shows "Ready to play" wherever it appears in the catalogue, and wins over a built-in copy.

Make yourself an administrator once, in the Supabase SQL editor. Use the confirmed email you sign in with, in lowercase:

```sql
insert into public.admins (email) values ('you@example.com');
```

There is no way to do this from the site. To undo it, delete the row.

- **MP4:** paste one link per size of the same film, up to five. The quality is read from each file.
- **HLS:** paste the `.m3u8` link. Its qualities come from the playlist.
- **Subtitles:** add `.srt` or `.vtt` files and choose the language.

"Check links" loads the video in your browser before anything is saved. It refuses links that do not play, are live, do not allow skipping, or (for MP4) are different lengths, since those would drift apart. The host must allow playback from other sites (CORS) for HLS. If a host hides its file sizes, the data counter uses a rough guess.

Linked films belong to the room you add them in. Your partner can watch them, and their browser needs the address to play them, so do not use a link that only you may see. A link that expires has to be replaced; use a licensed service (below) when links need signing.

## Stremio

Settings → External integrations has links that open Stremio. It is a separate app: it plays on its own, and nothing from it reaches the shared player, the sync or the data counter.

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
| `qualities` | Optional, MP4 only. The sizes on offer, such as `[{"height":360,"kbps":600},{"height":720,"kbps":1800}]`. Put `{quality}` in the `url`. Low-data mode then picks 360p or below. HLS needs nothing here |

The signature is the hex HMAC-SHA256 of `{ref}` followed directly by `{expires}`. The key stays on the server.

If a service signs links differently or needs an API call, register a provider on `mediaRegistry` in `src/lib/providers.ts` (the types are in `src/lib/media-registry.ts`). A wholly new kind of source also needs its name added to the `Source` type and to the `provider` check in the database. The player and sync code do not change.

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


## Finding a film and planning data

Browse → Watch now lists actual ready sources without fetching the full TMDB catalogue. The optional remaining-data filter excludes sources whose size is unknown and compares the estimated video bytes at the device's Auto quality with its remaining budget. It is a planning aid, not a network quota: voice, preloading, re-buffering, and browser-native HLS quality can change consumption. The film details page estimates the remaining film when resuming, and warns about known over-budget or missing low-quality sources.

Add a film → Internet Archive → Find open copies searches metadata for the film title and shows only items with recognized CC BY/CC BY-SA, CC0 or public-domain-mark links. These are uploader claims, not verified licenses or exact movie matches. Review the original item, check both countries' rights, then explicitly select a link and confirm permission before adding it. No search result is silently imported or played. The search does not guarantee modern commercial releases or even a playable MP4; the existing archive resolver checks available video variants.
