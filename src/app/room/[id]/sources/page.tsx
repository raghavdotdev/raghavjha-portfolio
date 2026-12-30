import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SourceManager } from "@/components/source-manager";
import { currentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Media sources" };
export default async function Page({ searchParams }: PageProps<"/room/[id]/sources">) {
  const { db } = await currentUser();
  if ((await db.rpc("am_i_admin")).data !== true) notFound();
  const id = Number((await searchParams).tmdb);
  return <SourceManager key={id || 0} start={Number.isInteger(id) && id > 0 ? id : null} />;
}
