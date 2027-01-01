// Operator-owned grants for independently reviewed, licensed editions.
// No remote provider response, magnet, tracker URL or room input can create a grant.
import { openSync, closeSync, fstatSync, readSync } from "node:fs";
import { createHash } from "node:crypto";
import { CATALOG } from "./catalog.mjs";
import { cleanMagnet } from "./input.mjs";

const MAX = 256 * 1024;
/** @typedef {{path:string,length:number,index:number}} FilePin */
/** @typedef {{id:string,title:string,year:number,license:string,attribution:string,imdbId:string,tmdbId:number|null,infoHash:string,file:FilePin,identity:{type:"movie",imdbId:string}|{type:"series",imdbId:string,season:number,episode:number}}} LicensedEdition */
const bounded = (s,n) => typeof s === "string" && s.trim() === s && s.length > 0 && s.length <= n && !/[\x00-\x1f\x7f]/.test(s);

/** Reject the whole document on malformed, ambiguous or duplicate entries. */
export function parseStreamEditions(raw) {
  try {
    if (typeof raw !== "string" || Buffer.byteLength(raw) > MAX) return [];
    const records = JSON.parse(raw);
    if (!Array.isArray(records) || records.length > 200) return [];
    /** @type {LicensedEdition[]} */
    const result = [];
    for (const r of records) {
      if (!r || r.rightsConfirmed !== true || !bounded(r.title,200) || !bounded(r.license,120) ||
          !bounded(r.attribution,500) || !Number.isInteger(r.year) || r.year < 1870 || r.year > 2100 ||
          typeof r.infoHash !== "string" || !/^[0-9a-f]{40}$/.test(r.infoHash) ||
          !r.identity || !/^tt\d{7,12}$/.test(r.identity.imdbId ?? "") || !r.file ||
          (r.tmdbId !== undefined && (!Number.isInteger(r.tmdbId) || r.tmdbId < 1 || r.tmdbId > 2147483647)) ||
          !bounded(r.file.path,512) || r.file.path.includes("\\") || r.file.path.split("/").some(p=>!p || p==="." || p==="..") ||
          !/\.(mp4|m4v|mkv|webm|avi|mov)$/i.test(r.file.path) ||
          !Number.isInteger(r.file.index) || r.file.index < 0 || r.file.index > 999 ||
          !Number.isSafeInteger(r.file.length) || r.file.length < 1 || r.file.length > 2_000_000_000) return [];
      const i = r.identity;
      /** @type {LicensedEdition["identity"]} */
      let identity;
      if (i.type === "movie" && i.season === undefined && i.episode === undefined) identity = {type:"movie",imdbId:i.imdbId};
      else if (i.type === "series" && Number.isInteger(i.season) && i.season >= 0 && i.season <= 9999 &&
        Number.isInteger(i.episode) && i.episode >= 1 && i.episode <= 9999) identity = {type:"series",imdbId:i.imdbId,season:i.season,episode:i.episode};
      else return [];
      const file={path:r.file.path,length:r.file.length,index:r.file.index};
      // Bind the opaque ID to the exact independently reviewed bytes and media identity.
      const id="licensed-"+createHash("sha256").update(JSON.stringify([r.infoHash,file,identity,r.tmdbId??null])).digest("hex");
      if (result.some(x=>x.id===id)) return [];
      result.push({id,title:r.title,year:r.year,license:r.license,attribution:r.attribution,imdbId:identity.imdbId,tmdbId:r.tmdbId??null,infoHash:r.infoHash,file,identity});
    }
    return result;
  } catch { return []; }
}

/** Read an operator-controlled local file at request time. Fail closed on missing,
 * oversized or malformed grants. The legacy open-film catalogue is unaffected. */
export function licensedStreamEditions(file = process.env.AFTERHOURS_LICENSED_EDITIONS_FILE) {
  if (!file || !file.startsWith("/")) return [];
  let fd;
  try {
    fd = openSync(file,"r");
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX || stat.size < 1) return [];
    const data = Buffer.alloc(stat.size+1);
    const count = readSync(fd,data,0,data.length,0);
    if (count !== stat.size) return [];
    return parseStreamEditions(data.subarray(0,count).toString("utf8"));
  } catch { return []; }
  finally { if(fd!==undefined) closeSync(fd); }
}
export function streamEdition(id) {
  return CATALOG.find(item=>item.id===id) ?? licensedStreamEditions().find(item=>item.id===id);
}
export function streamEditionIdentity(item) {
  return "identity" in item ? item.identity : {type:"movie",imdbId:item.imdbId};
}
export function streamEditionMagnet(item) {
  // Only the same fixed tracker as the existing reviewed pipeline; no external hints.
  return cleanMagnet("magnet:?xt=urn:btih:"+item.infoHash+"&tr="+encodeURIComponent("udp://tracker.opentrackr.org:1337"));
}
