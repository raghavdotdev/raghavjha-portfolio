/** Server-owned provider configuration; no network access. */
export type AddonEntry = {
  id: string; name: string; manifestUrl: string; expectedAddonId?: string; trustedOrigin: string; builtIn?: true;
};
// Fixed, server-owned manifest. Room users never supply its network destination.
export const EMBEDDED_ADDON: Readonly<AddonEntry> = Object.freeze({
  id: "torrentio",
  name: "Torrentio",
  manifestUrl: "https://torrentio.strem.fun/manifest.json",
  trustedOrigin: "https://torrentio.strem.fun",
  builtIn: true,
});

export function configuredAddons(raw: string | undefined): AddonEntry[] {
  return [{...EMBEDDED_ADDON}, ...parseApprovedAddons(raw).filter(entry =>
    entry.id !== EMBEDDED_ADDON.id && entry.manifestUrl !== EMBEDDED_ADDON.manifestUrl)];
}

const validId = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9-]{1,60}$/.test(s);
export function addonManifestLink(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2000) return null;
  const input = raw.trim().replace(/^stremio:\/\//i, "https://");
  try {
    const u = new URL(input);
    return u.protocol === "https:" && !u.username && !u.password && !u.search &&
      !u.hash && u.pathname.endsWith("/manifest.json") ? u.href : null;
  } catch { return null; }
}
export function parseApprovedAddons(raw: string | undefined): AddonEntry[] {
  if (!raw) return [];
  try {
    const records: unknown = JSON.parse(raw);
    if (!Array.isArray(records) || records.length > 20) return [];
    const entries: AddonEntry[] = [];
    for (const r of records) {
      if (!r || typeof r !== "object" || !validId(r.id) ||
          typeof r.name !== "string" || !r.name.trim() || r.name.length > 100 ||
          typeof r.expectedAddonId !== "string" || !r.expectedAddonId.trim() || r.expectedAddonId.length > 150) return [];
      const manifestUrl = addonManifestLink(r.manifestUrl);
      if (!manifestUrl || typeof r.trustedOrigin !== "string" ||
          new URL(manifestUrl).origin !== r.trustedOrigin ||
          entries.some(e => e.id === r.id || e.manifestUrl === manifestUrl)) return [];
      entries.push({ id: r.id, name: r.name, expectedAddonId: r.expectedAddonId, trustedOrigin: r.trustedOrigin, manifestUrl });
    }
    return entries;
  } catch { return []; }
}
export function findApprovedAddon(entries: AddonEntry[], pastedLink: unknown): AddonEntry | undefined {
  const link = addonManifestLink(pastedLink);
  return link ? entries.find(e => e.manifestUrl === link) : undefined;
}
