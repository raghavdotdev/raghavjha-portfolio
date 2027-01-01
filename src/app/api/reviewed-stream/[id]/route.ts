import { handler, requireSource } from "@/lib/api";
import { relayReviewedStream } from "@/lib/reviewed-stream";

const stream = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  // Supabase RLS checks the caller's room membership on every GET or seek.
  const { source } = await requireSource((await params).id, true);
  return relayReviewedStream(source, req);
});
export const GET = stream;
export const HEAD = stream;
