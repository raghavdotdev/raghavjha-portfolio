// Fixed, reviewed editions from WebTorrent's published free-torrent index.
// Do not search arbitrary torrent trackers or infer rights from a movie title.
import { cleanMagnet } from "./input.mjs";

/** @typedef {{id:string,imdbId:string,title:string,year:number,license:string,licenseUrl:string,infoHash:string,sourceUrl:string,descriptorUrl:string,file?:{path:string,length:number,index?:number}}} ReviewedCatalogueItem */
/** @type {readonly Readonly<ReviewedCatalogueItem>[]} */
export const CATALOG = Object.freeze([
  {
    "id": "big-buck-bunny",
    "imdbId": "tt1254207",
    "title": "Big Buck Bunny",
    "year": 2008,
    "license": "CC BY 3.0",
    "licenseUrl": "https://peach.blender.org/about/",
    "infoHash": "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c",
    "sourceUrl": "https://webtorrent.io/free-torrents",
    "descriptorUrl": "https://webtorrent.io/torrents/big-buck-bunny.torrent"
  },
  {
    "id": "sintel",
    "imdbId": "tt1727587",
    "title": "Sintel",
    "year": 2010,
    "license": "CC BY 3.0",
    "licenseUrl": "https://durian.blender.org/sharing/",
    "infoHash": "08ada5a7a6183aae1e09d831df6748d566095a10",
    "sourceUrl": "https://webtorrent.io/free-torrents",
    "descriptorUrl": "https://webtorrent.io/torrents/sintel.torrent"
  },
  {
    "id": "tears-of-steel",
    "imdbId": "tt2285752",
    "title": "Tears of Steel",
    "year": 2012,
    "license": "CC BY 3.0",
    "licenseUrl": "https://mango.blender.org/about/",
    "infoHash": "209c8226b299b308beaf2b9cd3fb49212dbd13ec",
    "sourceUrl": "https://webtorrent.io/free-torrents",
    "descriptorUrl": "https://webtorrent.io/torrents/tears-of-steel.torrent"
  }
].map(item => Object.freeze(item)));

export function findCatalog(query = "") {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return CATALOG.filter((item) => words.every((word) => `${item.title} ${item.id} ${item.year}`.toLowerCase().includes(word)));
}

export function resolveCatalog(options) {
  if (options.catalog === undefined) return options;
  const item = CATALOG.find((film) => film.id === options.catalog);
  if (!item) throw new Error("Catalogue title not found. Use --list-catalog.");
  if (["title", "license", "torrent", "magnet", "file"].some((key) => options[key] !== undefined)) {
    throw new Error("--catalog cannot be combined with title, license, torrent, magnet or file overrides.");
  }
  // The hash is pinned to the listed edition. No web seeds or arbitrary source URLs.
  const tracker = encodeURIComponent("udp://tracker.opentrackr.org:1337");
  return { ...options, title: item.title, license: `${item.license}; Blender Foundation; ${item.licenseUrl}`, magnet: cleanMagnet(`magnet:?xt=urn:btih:${item.infoHash}&tr=${tracker}`) };
}

export function formatCatalog(query) {
  const results = findCatalog(query);
  return results.length ? results.map((film) => `${film.id}\t${film.title} (${film.year})\t${film.license}\n  Rights: ${film.licenseUrl}\n  Source: ${film.sourceUrl}`).join("\n") : "No reviewed catalogue films match. This does not search commercial releases.";
}

