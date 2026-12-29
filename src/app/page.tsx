import Link from "next/link";
import { redirect } from "next/navigation";
import { Front } from "@/components/front";
import { btn } from "@/components/ui-classes";
import { currentUser } from "@/lib/supabase/server";

export default async function Home() {
  const { db, user } = await currentUser();
  if (user) {
    const { data } = await db.from("room_members").select("room_id, rooms(name)").eq("user_id", user.id).order("joined_at");
    if (data?.length === 1) redirect(`/room/${data[0].room_id}`);
    if (!data?.length) redirect(user.guest ? "/signin" : "/start");
    return (
      <Front heading="Which room tonight?">
        <ul className="space-y-3">{(data as unknown as { room_id: string; rooms: { name: string } }[]).map((r) => (
          <li key={r.room_id}><Link href={`/room/${r.room_id}`} className="glass block rounded-2xl px-5 py-4 font-title text-xl hover:border-rose/40">{r.rooms.name}</Link></li>
        ))}</ul>
      </Front>
    );
  }
  return (
    <Front heading="Two cities. One screen. The same second." sub="A private cinema for you and the person you miss. Press play and it plays for both of you.">
      <Link href="/signin" className={btn("primary", "w-full")}>Open your room</Link>
      <p className="mt-5 text-center text-sm text-ash">Been invited? Just open the link you were sent.</p>
    </Front>
  );
}
