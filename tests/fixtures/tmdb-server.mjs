// A stand-in for TMDB used ONLY by the automated tests. It copies the response shapes, not real data.
import { createServer } from "node:http";
const film = (id, title, extra = {}) => ({ id, title, media_type: "movie", release_date: "2020-05-01", poster_path: null, backdrop_path: null, vote_average: 7.4, vote_count: 900, original_language: "hi", overview: "A test film.", ...extra });
createServer((q, r) => {
  const u = new URL(q.url, "http://x"), p = u.pathname.replace("/3", "");
  const send = (c, b) => { r.writeHead(c, { "content-type": "application/json" }); r.end(JSON.stringify(b)); };
  if (!p || p === "/") return send(200, {});
  if (q.headers.authorization !== "Bearer test-token") return send(401, {});
  const list = (results) => send(200, { page: Number(u.searchParams.get("page") ?? 1), total_pages: 2, results });
  if (p === "/trending/all/week") return list([film(1, "Trending Test"), { id: 9, media_type: "person", name: "Nobody" }]);
  if (p === "/search/multi") return list([film(4808, "Charade", { original_language: "en" }), film(2, `Match for ${u.searchParams.get("query")}`)]);
  if (p.startsWith("/discover/")) return list([film(3, `Lang ${u.searchParams.get("with_original_language") ?? "any"} page ${u.searchParams.get("page")}`), film(4, `Genre ${u.searchParams.get("with_genres") ?? "any"}`)]);
  if (p.startsWith("/genre/")) return send(200, { genres: [{ id: 18, name: "Drama" }] });
  if (p === "/movie/4808") return send(200, film(4808, "Charade", { original_language: "en" }));
  if (p === "/movie/10378") return send(200, film(10378, "Big Buck Bunny", { original_language: "en" }));
  if (p === "/movie/2") return send(200, film(2, "Match Two", { tagline: "Tag", runtime: 101, genres: [{ id: 18, name: "Drama" }], videos: { results: [{ site: "YouTube", type: "Trailer", key: "abc", official: true }] }, credits: { cast: [{ name: "Some Actor" }], crew: [{ job: "Director", name: "Some Director" }] }, "watch/providers": { results: { US: { link: "https://example.com", flatrate: [{ provider_name: "StreamCo" }] }, IN: { flatrate: [{ provider_name: "StreamCo" }] } } } }));
  send(404, {});
}).listen(Number(process.argv[2]));
