# Stremio add-on protocol foundation

Afterhours includes an offline parser for the movie-stream subset of the [Stremio add-on protocol](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md) in `src/lib/stremio-protocol.ts`.

It recognizes movie stream resources in manifests and converts direct HTTPS MP4/HLS responses to the existing `MediaSource` type **only when the exact address is already approved for the requested film**. Torrent hashes, magnet links, external-player links, credentials and proxy hints are not supported. An approved URL is still not proof of rights; the operator must verify permission and the current source.

This is deliberately an offline foundation, not a registered provider, network client or public endpoint. No add-on server is contacted, no source records are created, and the administrator source manager, torrent importer, playback and synchronization remain unchanged. A future authorized provider would need independently reviewed source records, operator configuration and integration tests.

Run the unit tests with `npm test -- tests/unit/stremio-protocol.test.ts`.
