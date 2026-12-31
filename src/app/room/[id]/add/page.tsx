import type { Metadata } from "next";
import { AddFilm } from "@/components/add-film";
export const metadata: Metadata = { title: "Add a film" };
export default async function Page({ searchParams }: PageProps<"/room/[id]/add">) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  return <AddFilm initialArchive={one(q.open) === "1"} title={one(q.title)} year={Number(one(q.year)) || null} tmdb={Number(one(q.tmdb)) || null} type={one(q.type) === "tv" ? "tv" : "movie"} />;
}
