import { FilmPage } from "@/components/film-page";
export default async function Page({ params }: PageProps<"/room/[id]/film/[film]">) { return <FilmPage id={(await params).film} />; }
