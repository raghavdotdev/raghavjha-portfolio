import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocked = vi.hoisted(() => ({ verify: vi.fn(), upsert: vi.fn(), requireUser: vi.fn() }));
vi.mock("@/lib/api", () => ({
  fail: (status: number, error: string) => Response.json({ error }, { status }),
  handler: (fn: (req: Request) => Promise<Response>) => async (req: Request) => {
    try { return await fn(req); } catch (error) { if (error instanceof Response) return error; throw error; }
  },
  isUuid: () => true,
  requireUser: mocked.requireUser,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/addon-source-approval", () => ({ addonSourceApproval: vi.fn() }));
vi.mock("@/lib/approved-addon-client", () => ({ verifyApprovedAddon: mocked.verify }));

import { GET, POST } from "@/app/api/admin/addons/route";
const room = "00000000-0000-4000-8000-000000000001";
const entry = { id: "example", name: "Owned media", manifestUrl: "https://addon.example.test/manifest.json", expectedAddonId: "owned.media", trustedOrigin: "https://addon.example.test" };
const request = (body: object) => new Request("https://afterhours.example.test/api/admin/addons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room, ...body }) });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("APPROVED_STREMIO_ADDONS", JSON.stringify([entry]));
  mocked.verify.mockResolvedValue(new URL(entry.manifestUrl));
  mocked.upsert.mockResolvedValue({ error: null });
  mocked.requireUser.mockResolvedValue({ db: {
    rpc: async () => ({ data: true }),
    from: (table: string) => table === "rooms" ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: room }, error: null }) }) }) } : { upsert: mocked.upsert, select: () => ({ eq: () => ({order: async()=>({data:[],error:null})}) }) },
  } });
});
afterEach(() => vi.unstubAllEnvs());
describe("add-on link check", () => {
  it("validates an approved manifest without saving", async () => {
    const res = await POST(request({ action: "check", link: entry.manifestUrl }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ verified: true, id: entry.id, name: entry.name });
    expect(mocked.verify).toHaveBeenCalledWith(entry);
    expect(mocked.upsert).not.toHaveBeenCalled();
  });
  it("never contacts an unapproved add-on", async () => {
    const res = await POST(request({ action: "check", link: "https://unverified.example.test/manifest.json" }));
    expect(res.status).toBe(400);
    expect(mocked.verify).not.toHaveBeenCalled();
    expect(mocked.upsert).not.toHaveBeenCalled();
  });
  it("requires permission confirmation for registration", async () => {
    expect((await POST(request({ action: "register", link: entry.manifestUrl }))).status).toBe(400);
    expect(mocked.upsert).not.toHaveBeenCalled();
    expect((await POST(request({ action: "register", link: entry.manifestUrl, rights: true }))).status).toBe(200);
    expect(mocked.upsert).toHaveBeenCalledTimes(1);
  });
});


it("lists the embedded provider without an environment setting or saved registration", async () => {
  vi.stubEnv("APPROVED_STREMIO_ADDONS","");
  const res=await GET(new Request("https://afterhours.example.test/api/admin/addons?room="+room));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({configured:1,addons:[{id:"torrentio",name:"Torrentio",active:true,builtIn:true}]});
  expect(mocked.upsert).not.toHaveBeenCalled();
  expect(mocked.verify).not.toHaveBeenCalled();
});
