/** Metadata only. An uploader's licence claim is not proof of rights. */
export type ArchiveCandidate = { identifier: string; title: string; year: string; license: string };

const scalar = (v: unknown): string => typeof v === "string" ? v : typeof v === "number" ? String(v) : Array.isArray(v) ? scalar(v[0]) : "";

export function openLicense(raw: unknown): string | null {
  const value = scalar(raw);
  try {
    const u = new URL(value);
    if (u.hostname !== "creativecommons.org" && u.hostname !== "www.creativecommons.org") return null;
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const path = u.pathname.replace(/\/$/, "");
    if (!/^\/(licenses\/(by|by-sa)\/(2\.0|2\.5|3\.0|4\.0)|publicdomain\/(zero|mark)\/1\.0)$/.test(path)) return null;
    return `https://creativecommons.org${path}/`;
  } catch { return null; }
}

export function archiveSearchUrl(title: string): URL {
  // Treat the title as a phrase, not user-provided Lucene syntax.
  const phrase = title.trim().slice(0, 150).replace(/["\\]/g, " ").replace(/[\u0000-\u001f]/g, " ");
  const u = new URL("https://archive.org/advancedsearch.php");
  u.searchParams.set("q", `mediatype:movies AND title:"${phrase}" AND licenseurl:*`);
  for (const f of ["identifier", "title", "year", "licenseurl"]) u.searchParams.append("fl[]", f);
  u.searchParams.set("rows", "30");
  u.searchParams.set("output", "json");
  return u;
}

export function openCandidates(docs: unknown): ArchiveCandidate[] {
  if (!Array.isArray(docs)) return [];
  const out: ArchiveCandidate[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    if (!d || typeof d !== "object") continue;
    const item = d as Record<string, unknown>;
    const identifier = scalar(item.identifier);
    const title = scalar(item.title);
    const license = openLicense(item.licenseurl);
    if (!/^[\w.-]{2,120}$/.test(identifier) || !title || !license || seen.has(identifier)) continue;
    seen.add(identifier);
    out.push({ identifier, title: title.slice(0, 200), year: scalar(item.year).slice(0, 12), license });
    if (out.length >= 10) break;
  }
  return out;
}
