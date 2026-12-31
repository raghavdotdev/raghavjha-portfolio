import type { Metadata } from "next";
import { parseEpisodeIdentifier } from "@/lib/media-identifiers";
import { notFound } from "next/navigation";
import { AddFilm } from "@/components/add-film";
export const metadata: Metadata = { title: "Add a film" };
export default async function Page({ searchParams }: PageProps<"/room/[id]/add">) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const wantsEpisode = q.season !== undefined || q.episode !== undefined;
  const episode = wantsEpisode && one(q.type) === "tv" ? parseEpisodeIdentifier(one(q.tmdb), one(q.season), one(q.episode)) : null;
  if (wantsEpisode && !episode) notFound();
  return <AddFilm episode={episode} initialArchive={one(q.open) === "1"} title={one(q.title)} year={Number(one(q.year)) || null} tmdb={Number(one(q.tmdb)) || null} type={one(q.type) === "tv" ? "tv" : "movie"} />;
}

