import { expect,it,vi } from "vitest";
import { requirePublishedEdition } from "@/lib/api";
import type { SourceRow } from "@/lib/providers";

vi.mock("server-only",()=>({}));
vi.mock("@/lib/supabase/server",()=>({currentUser:vi.fn()}));
const ref="licensed-"+"a".repeat(64);
const source={provider:"reviewed_torrent",ref} as SourceRow;
function dbWith(result:{data:unknown;error?:unknown}) {
  const maybeSingle=vi.fn().mockResolvedValue(result);
  const eq=vi.fn().mockReturnValue({eq:vi.fn().mockReturnValue({maybeSingle})});
  const from=vi.fn().mockReturnValue({select:vi.fn().mockReturnValue({eq})});
  return {db:{from} as unknown as Parameters<typeof requirePublishedEdition>[0],from,eq};
}
it("requires publication for added editions, fails closed on revoked or unavailable metadata",async()=>{
  const active=dbWith({data:{id:ref}});
  await expect(requirePublishedEdition(active.db,source)).resolves.toBeUndefined();
  expect(active.from).toHaveBeenCalledWith("licensed_stream_editions");
  expect(active.eq).toHaveBeenCalledWith("id",ref);
  const revoked=dbWith({data:null});
  await expect(requirePublishedEdition(revoked.db,source)).rejects.toMatchObject({status:404});
  const unavailable=dbWith({data:null,error:new Error("offline")});
  await expect(requirePublishedEdition(unavailable.db,source)).rejects.toMatchObject({status:503});
  await expect(requirePublishedEdition(revoked.db,{...source,ref:"sintel"})).resolves.toBeUndefined();
  expect(revoked.from).toHaveBeenCalledTimes(1);
});
