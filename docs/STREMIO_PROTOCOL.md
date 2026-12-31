# Stremio add-on protocol foundation

Afterhours includes an offline parser for the movie-stream subset of the [Stremio add-on protocol](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md) in `src/lib/stremio-protocol.ts`.

It recognizes movie stream resources in manifests and converts direct HTTPS MP4/HLS responses to the existing `MediaSource` type **only when the exact address is already approved for the requested film**. Torrent hashes, magnet links, external-player links, credentials and proxy hints are not supported. An approved URL is still not proof of rights; the operator must verify permission and the current source.

The parser itself is deliberately offline. The separate server-only `src/lib/approved-addon-client.ts` foundation can query an operator-approved direct-video add-on for a previously reviewed movie. It requires an explicitly trusted HTTPS origin, expected add-on ID and a nonempty set of exact previously approved media URLs. Requests do not follow redirects, have an eight-second timeout and limit JSON to 256 KiB. The caller must supply this configuration from trusted server-side records, never browser inputs. The add-on host and its DNS must be operator reviewed; the client is not a general-purpose network sandbox. No provider is registered or configured by default, and no new source records, torrent imports or playback changes occur. A live provider requires a reviewed service, explicit operator configuration and integration testing.

Run the unit tests with `npm test -- tests/unit/stremio-protocol.test.ts tests/unit/approved-addon-client.test.ts`. The add-on client tests use synthetic responses and never contact an external service.
