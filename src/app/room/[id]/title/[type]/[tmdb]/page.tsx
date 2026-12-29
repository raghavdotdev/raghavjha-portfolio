import { TitlePage } from "@/components/title-page";
export default async function Page({ params }: PageProps<"/room/[id]/title/[type]/[tmdb]">) {
  const { type, tmdb } = await params;
  return <TitlePage type={type === "tv" ? "tv" : "movie"} id={tmdb} />;
}
