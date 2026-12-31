# Stremio add-on protocol foundation

Afterhours includes an offline parser for the movie-stream subset of the [Stremio add-on protocol](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md) in `src/lib/stremio-protocol.ts`.

It recognizes movie stream resources in manifests and converts direct HTTPS MP4/HLS responses to the existing `MediaSource` type **only when the exact address is already approved for the requested film**. Torrent hashes, magnet links, external-player links, credentials and proxy hints are not supported. An approved URL is still not proof of rights; the operator must verify permission and the current source.

The parser itself is deliberately offline. The separate server-only `src/lib/approved-addon-client.ts` foundation can query an operator-approved direct-video add-on for a previously reviewed movie. It requires an explicitly trusted HTTPS origin, expected add-on ID and a nonempty set of exact previously approved media URLs. Requests do not follow redirects, have an eight-second timeout and limit JSON to 256 KiB. The caller must supply this configuration from trusted server-side records, never browser inputs. The add-on host and its DNS must be operator reviewed; the client is not a general-purpose network sandbox. No provider is registered or configured by default, and no new source records, torrent imports or playback changes occur. A live provider requires a reviewed service, explicit operator configuration and integration testing.

Run the unit tests with `npm test -- tests/unit/stremio-protocol.test.ts tests/unit/approved-addon-client.test.ts`. The add-on client tests use synthetic responses and never contact an external service.

## Administrator link management

Settings → External integrations → Approved add-ons accepts an exact manifest link from a server-side `APPROVED_STREMIO_ADDONS` allowlist. Set this only after the service operator has verified rights and reviewed the server's host and DNS. Each JSON entry contains `id`, `name`, `manifestUrl`, `expectedAddonId` and `trustedOrigin`; no arbitrary pasted URL is fetched. HTTPS and equivalent stremio links are accepted only when they resolve to the same allowlisted manifest. Credentials, query strings and fragments are rejected.

Apply `20261230000002_room_addons.sql` through the established migration workflow before using the settings page. Room selections store only IDs, and row-level security restricts them to administrators who are room members. An ID removed from configuration becomes inactive. Saving an approved add-on does not grant rights to new media or enable automatic playback, torrent downloads, or imports. The existing media catalogue and playback authorization remain required.

The **Check manifest link** button accepts just the link for diagnostics. It validates the URL, server allowlist, and expected manifest identity without writing a room selection. Saving still requires permission confirmation and repeats the server checks. Arbitrary, unapproved manifest URLs are never contacted.
