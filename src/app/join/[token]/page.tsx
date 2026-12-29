import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HomeLink, JoinForm } from "@/components/auth-forms";
import { Front } from "@/components/front";
import { currentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "You're invited", description: "Someone saved you a seat." };
type Invite = { room_id: string; room_name: string; host_name: string; is_member: boolean; full: boolean; guest: { name: string; avatar: string; returnable: boolean } | null };

export default async function Page({ params }: PageProps<"/join/[token]">) {
  const { token } = await params;
  const { db, user } = await currentUser();
  const { data } = await db.rpc("peek_invite", { p_token: token });
  const invite = data as Invite | null;
  if (!invite) return <Front heading="This invitation has expired." sub="Ask for the new link. It only takes a moment."><HomeLink /></Front>;
  if (invite.is_member) redirect(`/room/${invite.room_id}`);
  if (invite.full && !invite.guest?.returnable)
    return <Front heading="Both seats are taken." sub={`If one of them is yours, sign in to ${invite.room_name}.`}><HomeLink /></Front>;
  return (
    <Front heading={invite.full ? invite.room_name : `${invite.host_name} saved you a seat.`} sub={invite.full ? undefined : `You are invited to ${invite.room_name}, a private cinema for two.`}>
      <JoinForm token={token} signedIn={!!user} guest={invite.full ? invite.guest : null} />
    </Front>
  );
}
