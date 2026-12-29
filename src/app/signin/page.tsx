import type { Metadata } from "next";
import { SignInForm } from "@/components/auth-forms";
import { Front } from "@/components/front";
export const metadata: Metadata = { title: "Sign in" };
export default async function Page({ searchParams }: PageProps<"/signin">) {
  return <Front heading="Good evening."><SignInForm linkError={(await searchParams).error === "link"} /></Front>;
}
