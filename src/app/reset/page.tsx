import { redirect } from "next/navigation";
import { ResetForm } from "@/components/auth-forms";
import { Front } from "@/components/front";
import { currentUser } from "@/lib/supabase/server";
export default async function Page() {
  if (!(await currentUser()).user) redirect("/signin?error=link");
  return <Front heading="Choose a password."><ResetForm /></Front>;
}
