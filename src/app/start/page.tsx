import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CreateRoomForm } from "@/components/auth-forms";
import { Front } from "@/components/front";
import { currentUser } from "@/lib/supabase/server";
export const metadata: Metadata = { title: "Open a room" };
export default async function Page() {
  const { user } = await currentUser();
  if (!user) redirect("/signin");
  return <Front heading="Open a room for two." sub="It stays yours. You will get a link to send, and only one other person can use it."><CreateRoomForm /></Front>;
}
