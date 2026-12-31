# Approved external add-on integration

The server supports the stream-resource subset of the [Stremio manifest protocol](https://stremio.github.io/stremio-addon-sdk/api/responses/manifest.html) and [stream objects](https://stremio.github.io/stremio-addon-sdk/api/responses/stream.html). This is a compatibility adapter for media that is already authorized to stream, not a replacement for the approved catalogue or source registry.

## Setup and testing

1. The operator sets `APPROVED_STREMIO_ADDONS` to a JSON array of records with `id`, `name`, `manifestUrl`, `expectedAddonId`, and `trustedOrigin`. Example (placeholder host):
   ```json
   [{"id":"owned-library","name":"Owned library","manifestUrl":"https://addon.example.test/manifest.json","expectedAddonId":"example.owned","trustedOrigin":"https://addon.example.test"}]
   ```
2. A room administrator checks and registers that approved manifest in settings, confirming permission.
3. Add an authorized direct MP4/HLS or reviewed torrent source to the room. For direct sources the existing catalogue link must identify the exact movie or episode. The reviewed torrent catalogue includes fixed IMDb IDs for Big Buck Bunny, Sintel and Tears of Steel (the same editions already pinned by the worker).
4. In **Approved add-ons**, select the existing source and choose **Test response** beside a registered provider. The server verifies the manifest, requests the exact video identity, and displays matching authorized responses. The link opens the existing authorized source; preview never creates sources, starts a worker, or reveals a provider URL.

## Compatibility and boundaries

- String stream resources inherit manifest type and identifier-prefix filters. Object resources can override these. Movie and series stream resources are supported; for series the address is derived from the series IMDb ID and selected season/episode coordinates, not an episode's standalone IMDb ID.
- Direct responses must be exact approved HTTPS MP4/HLS addresses. Mixed or ambiguous source selectors, embedded credentials, other formats and external web pages are rejected. Restricted-country hints and proxy headers are not supported, and direct video marked not web ready is not offered.
- Torrent responses are matched by a normalized 40-character v1 info hash to an already reviewed catalogue edition **for that source**. Provider trackers/DHT endpoints, magnets and file indices are not passed to the worker. Explicit file indices must match a separately reviewed pin; currently the catalogue does not pin any explicit indices, so omitted indices are accepted only with the worker's unambiguous reviewed-file selection. Unknown torrents never become playable.
- Optional name, description (including the legacy title field), filename, byte-size, video hash and binge-group hints are bounded informational metadata. They are not used as file paths, authorization, or remote requests. External subtitle URLs and unknown fields are ignored; the player retains its existing authorized subtitle workflow.
- Requests are made only to the server-approved HTTPS manifest origin, with redirects disabled, no credentials, a response-size cap and timeout. The preview route checks admin status, registration in the specified room and source rights/scope via the existing database policies.
- Tests use synthetic response fixtures, not live third-party provider responses. Provider-specific authentication, arbitrary external URLs, arbitrary torrent ingestion, external subtitle fetching, and third-party proxy/header handling are not enabled.

No new database migration is required. Live testing still requires an operator-approved, registered provider returning a matching source; torrent playback requires the private reviewed streaming backend to be deployed.
