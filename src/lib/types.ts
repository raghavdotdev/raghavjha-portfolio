export type Profile = { id: string; display_name: string; avatar: string; time_zone: string };
export type Room = { id: string; name: string; owner_id: string; pause_on_buffer: boolean };
export type Rendition = { height: number; kbps: number; bytes?: number; ref?: string };
export type SubtitleRef = { lang: string; label: string; ref: string };
export type Source = {
  id: string; room_id: string | null; title: string; year: number | null; synopsis: string;
  provider: "bundled" | "direct" | "archive" | "storage" | "local" | "configured" | "managed" | "reviewed_torrent";
  kind: "mp4" | "hls" | "file"; ref: string; license: string; attribution: string;
  still: string | null; tmdb_id: number | null; media_type: "movie" | "tv" | null;
  season_number?: number | null; episode_number?: number | null;
  duration_s: number | null; renditions: Rendition[]; subtitles: SubtitleRef[];
  status: "uploading" | "processing" | "ready" | "failed"; error: string | null; created_at: string;
};
export type PlaybackState = {
  room_id: string; source_id: string | null; playing: boolean; held: boolean;
  position: number; effective_at: string; version: number; updated_by: string | null;
};
export type Message = { id: string; room_id: string; user_id: string; body: string; created_at: string };
export type WatchlistItem = {
  id: string; tmdb_id: number | null; media_type: "movie" | "tv" | null; source_id: string | null;
  title: string; year: number | null; poster_path: string | null; added_by: string | null; created_at: string;
};
export type HistoryItem = {
  source_id: string; position: number; duration: number | null; completed: boolean;
  together: boolean; last_watched_at: string;
};
export type MovieNight = { id: string; title: string; source_id: string | null; starts_at: string; created_by: string | null };

/** What the server hands the player once access has been checked. */
export type Playable = {
  id: string; kind: "mp4" | "hls" | "file"; url: string;
  timeline?: "event" | "seekable";
  variants: { height: number; kbps: number; url: string }[];
  subtitles: { lang: string; label: string; url: string }[];
};

/** lobby: elsewhere in the room. tap: the browser needs a tap before it will play sound. */
export type Presence = {
  status: "lobby" | "loading" | "ready" | "watching" | "buffering" | "tap" | "file";
  voice: boolean; muted: boolean;
};

export type CatalogItem = {
  tmdb_id: number; media_type: "movie" | "tv"; title: string; year: number | null;
  poster: string | null; backdrop: string | null; rating: number | null; overview: string; lang: string;
};
export type WatchProvider = { name: string; type: "stream" | "rent" | "buy" | "free" };
export type CatalogSeason = { number: number; name: string; episodeCount: number };
export type CatalogEpisode = { id: number; season: number; number: number; name: string; overview: string; runtime: number | null; airDate: string | null; imdbId: string | null };
export type CatalogDetail = CatalogItem & {
  imdb_id?: string | null;
  seasons?: CatalogSeason[];
  genres: string[]; runtime: number | null; tagline: string; cast: string[]; director: string | null;
  trailer: string | null; providers: { US: WatchProvider[]; IN: WatchProvider[]; link: string | null };
};

