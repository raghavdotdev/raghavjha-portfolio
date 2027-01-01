import { handler, requireSource } from "@/lib/api";
import { relayReviewedHls } from "@/lib/reviewed-stream";

const stream = handler(async (req: Request, { params }: { params: Promise<{ id: string; asset: string }> }) => {
  const { id, asset } = await params;
  const { source } = await requireSource(id, true);
  return relayReviewedHls(source, asset, req);
});
export const GET = stream;
export const HEAD = stream;
