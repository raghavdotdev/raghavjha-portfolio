import "server-only";
import { findApprovedAddon, parseApprovedAddons, type AddonEntry } from "./addon-config";
import { addonSourceApproval } from "./addon-source-approval";
import type { SourceRow } from "./providers";
import type { AddonIdentity, ApprovedAddonStreams } from "./stremio-protocol";

export type AddonSourceGrant = {identity: AddonIdentity; approval: ApprovedAddonStreams};

/** Operator-owned authorization policy. A missing grant denies access.
 * This contract is separate from authentication, room RLS, manifest validation,
 * source matching and the streaming worker's independent trust boundary. */
export interface AddonAuthorizationPolicy {
  providers(): AddonEntry[] | Promise<AddonEntry[]>;
  providerForLink(link: unknown): AddonEntry | undefined | Promise<AddonEntry | undefined>;
  providerForId(id: string): AddonEntry | undefined | Promise<AddonEntry | undefined>;
  source(row: SourceRow): Promise<AddonSourceGrant | null>;
}

/** Replace the implementation here when deploying a new operator policy.
 * Keep entries server-owned and source grants tied to independently verified media.
 * No provider or torrent returned by a remote service is trusted by default. */
const providers = () => parseApprovedAddons(process.env.APPROVED_STREMIO_ADDONS);
export const addonAuthorization: AddonAuthorizationPolicy = {
  providers,
  providerForLink: link => findApprovedAddon(providers(), link),
  providerForId: id => providers().find(entry => entry.id === id),
  source: addonSourceApproval,
};
