# Approved external add-on integration

The server supports the stream-resource subset of the [Stremio manifest protocol](https://stremio.github.io/stremio-addon-sdk/api/responses/manifest.html) and [stream objects](https://stremio.github.io/stremio-addon-sdk/api/responses/stream.html). This is a compatibility adapter for media that is already authorized to stream, not a replacement for the approved catalogue or source registry.

## Setup and testing

The fixed provider is defined in `src/lib/addon-config.ts`. It appears automatically in room settings without an environment variable, manifest-ID setting or room registration. The server checks supported stream capabilities when used. Room access, source matching and playback compatibility remain unchanged.

For optional additional providers:

1. The operator sets `APPROVED_STREMIO_ADDONS` to a JSON array of records with `id`, `name`, `manifestUrl`, `expectedAddonId`, and `trustedOrigin`. Example (placeholder host):
   ```json
   [{"id":"owned-library","name":"Owned library","manifestUrl":"https://addon.example.test/manifest.json","expectedAddonId":"example.owned","trustedOrigin":"https://addon.example.test"}]
   ```
2. A room administrator checks and registers that approved manifest in settings, confirming permission.
3. Add an authorized direct MP4/HLS or reviewed torrent source to the room. For direct sources the existing catalogue link must identify the exact movie or episode. The built-in reviewed torrent catalogue includes Big Buck Bunny, Sintel and Tears of Steel; additional independently licensed editions can be registered at runtime as described in [the worker guide](TORRENT_STREAMING.md#runtime-licensed-editions).
4. In **Approved add-ons**, select the existing source and choose **Test response** beside the built-in or a registered provider. The server verifies the manifest, requests the exact video identity, and displays matching authorized candidates. Preview does not create sources, start a worker, or expose a provider URL. Choose **Prepare and play together** to recheck room/source authorization and the provider match, then either warm the private reviewed torrent session or perform a direct-video browser compatibility check before loading the existing synchronized source. This action may connect the reviewed torrent worker to peers.

## Compatibility and boundaries

- String stream resources inherit manifest type and identifier-prefix filters. Object resources can override these. Movie and series stream resources are supported; for series the address is derived from the series IMDb ID and selected season/episode coordinates, not an episode's standalone IMDb ID.
- Direct responses must be exact approved HTTPS MP4/HLS addresses. Mixed or ambiguous source selectors, embedded credentials, other formats and external web pages are rejected. Restricted-country hints and proxy headers are not supported, and direct video marked not web ready is not offered.
- Torrent responses are matched by a normalized 40-character v1 info hash to an already reviewed catalogue edition **for that source**. Provider trackers/DHT endpoints, magnets and file indices are not passed to the worker. An explicit file index must match a separately reviewed pin when present; on a catalogue edition without an explicit index pin, it is retained internally as an assertion and compared with the independent worker-selected index during preparation. The provider index is never a selector or passed to the worker. The worker rejects an ambiguous unpinned multi-video descriptor and verifies reviewed path, byte length and pinned index for reviewed multi-file editions. Unknown torrents never become playable.
- Optional name, description (including the legacy title field), filename, byte-size, video hash and binge-group hints are bounded informational metadata. They are not used as file paths, authorization, or remote requests. External subtitle URLs and unknown fields are ignored; the player retains its existing authorized subtitle workflow.
- Requests are made only to the server-approved HTTPS manifest origin, with redirects disabled, no credentials, a response-size cap and timeout. The preview route checks admin status, room access (and registration for additional providers), and source rights/scope via the existing database policies.
- Tests use synthetic response fixtures, not live third-party provider responses. Provider-specific authentication, arbitrary external URLs, arbitrary torrent ingestion, external subtitle fetching, and third-party proxy/header handling are not enabled.

The legacy administrator preview requires no new migration; title-page discovery requires the migration described below. Live testing still requires the built-in or an operator-approved registered provider returning a matching source; torrent playback requires the private reviewed streaming backend to be deployed.

## Playback preparation and failures

The gated preview API accepts an explicit `action: "prepare"`. It reruns the live provider lookup, matches only the existing source, and for a reviewed torrent calls the worker's private `/playback/<catalogue-id>` route. The pool deduplicates preparation and later media requests by catalogue ID, and expires idle sessions. The private response reports the verified metadata index and selected MP4 or HLS mode; raw hashes, filenames, indices and tracker endpoints are never accepted as worker request parameters or returned by the public preview API. The provider's asserted file index is compared only after the worker has made its independent selection. No session is opened for an unmatched catalogue ID. A mismatched assertion does not start synchronized playback; the independently opened reviewed session expires normally.

For direct-video candidates, the existing source/rendition and format must match. An explicit prepare action probes the approved video in the current browser (MP4 metadata and seekability, or HLS buffering), rather than doing server-side remote URL fetches. The regular player uses its existing quality selection and room synchronization. Other authorized renditions of the same source remain available; provider matches do not change the stored source.

The worker now performs the compatibility probe even with live conversion disabled. It distinguishes metadata timeouts, rejected file pins and incompatible formats. HLS mode indicates conversion has been selected, not that all segments are ready. The gateway returns fixed, actionable errors for provider failure, no match, worker disabled/unavailable, index mismatch, format incompatibility, and peer timeout. No raw provider/worker exception text is exposed by preparation. The user can retry, choose a different authorized source, or use the reviewed import/convert option.

Update the private worker and web app together. This integration is tested against generated local torrents and synthetic provider responses; the current fixed public catalogue has no multi-video file pin, and public swarm availability and two-device live synchronization still require deployment verification.

## Operator policy extension point and offline development

The registration and preparation routes use the server-only `src/lib/addon-authorization-policy.ts` contract. The default implementation combines the fixed provider with the configured allowlist and source decisions to the existing authorized catalogue. Operators implementing their own policy can replace the four functions in that module without modifying the routes. Return no provider or a null source grant for missing or rejected records. Provider records must be independently trusted server-side; source grants must identify verified media, not simply echo remote response fields. The registration, room/source permissions, manifest validation, source matching, and worker catalogue/file verification remain independent of the policy.

Run `npm run test:addon-policy` to exercise manifest verification, stream parsing and playback preparation using an isolated fixture policy, mock HTTPS responses and no environment configuration, database, provider or streaming worker. This test does not enable any runtime authorization bypass. The production default remains in effect until the operator implements a replacement.


## Discover and play from a title

Open a movie or expand an exact TV episode, then choose **Find sources**. Afterhours reads enabled providers for your room, checks their current manifests and responses, and lists matching independently authorized room/library sources. Discovery also queries a supported provider when no source grant exists yet. It shows unmatched, structurally supported results separately as non-playable metadata-only candidates (provider, format and optional size). It does not create a source, start a torrent session, or expose raw provider URLs, hashes or untrusted provider text. After independently registering the media or publishing a licensed edition, refresh discovery to find eligible matches. A provider failure is shown separately so another provider can still be selected.

A room owner who is also an administrator can discover independently published, active licensed editions even before they are added to the room. Both the metadata registry and the operator's local edition grant must match the requested title or episode. Selecting a published edition and confirming permission creates the existing reviewed room source through its authorized RPC; the provider response itself cannot create grants. Existing sources can be selected by either room member. Every eligible stream match is presented individually with an opaque, stable selection ID. Preparation rechecks that exact descriptor and refuses stale or ambiguous choices. For direct MP4 renditions, the initiating browser uses the selected rendition as a one-time initial quality preference when consistent with low-data mode; other room members retain independent quality preferences. To bound work, discovery checks up to 24 matching ready sources and 24 published editions per title.

**Prepare and play together** rechecks the selected provider, source authorization and provider response. Direct video is probed in the browser; the private reviewed worker independently selects and checks the pinned file and playback mode. Only after successful preparation does the client issue the existing synchronized load command. No live provider is required by the offline test suite.

Apply migration `20270101000002_room_addon_discovery.sql` before deploying the web update so all room members can read their room's registered provider IDs. Registration and removal remain admin-only. Previously published editions and the streaming worker require their existing configuration. A published edition may remain in the room if worker preparation fails, allowing a retry without duplicate imports.
