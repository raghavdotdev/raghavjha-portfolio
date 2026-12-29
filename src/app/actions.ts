"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { validTimeZone } from "@/lib/format";
import { currentUser, serverSupabase } from "@/lib/supabase/server";

export type FormState = { error?: string; notice?: string } | null;

const site = () => process.env.NEXT_PUBLIC_SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
const name = z.string().trim().min(1, "What should we call you?").max(40, "That name is a little long.");
const zone = z.string().transform((z) => (validTimeZone(z) ? z : "UTC"));
const email = z.string().trim().email("That email does not look right.");
const password = z.string().min(8, "Use at least 8 characters.");
const first = (e: z.ZodError) => e.issues[0].message;

const MESSAGES: Record<string, string> = {
  room_full: "Both seats in this room are taken.",
  invite_invalid: "This invitation has been replaced. Ask for the new link.",
  not_on_guest_list: "This email is not on the list of people who can open rooms here.",
  guests_cannot_open_rooms: "Add an email to your account before opening a room of your own.",
  too_many_rooms: "You already have five rooms.",
};
const say = (m: string) => Object.entries(MESSAGES).find(([k]) => m.includes(k))?.[1] ?? "That did not work. Please try again.";

export async function signIn(_: FormState, f: FormData): Promise<FormState> {
  const p = z.object({ email, password: z.string().min(1, "Enter your password.") }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: first(p.error) };
  const { error } = await (await serverSupabase()).auth.signInWithPassword(p.data);
  if (error) return { error: error.code === "email_not_confirmed" ? "Confirm your email first. The link is in your inbox." : "That email and password do not match." };
  redirect("/");
}

export async function signUp(_: FormState, f: FormData): Promise<FormState> {
  const p = z.object({ name, email, password, zone }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: first(p.error) };
  const db = await serverSupabase();
  const { data, error } = await db.auth.signUp({
    email: p.data.email, password: p.data.password,
    options: { emailRedirectTo: `${site()}/auth/callback`, data: { display_name: p.data.name, time_zone: p.data.zone } },
  });
  if (error) return { error: error.code === "user_already_exists" ? "You already have an account. Sign in instead." : error.message };
  if (!data.session) return { notice: "Check your inbox. The link there finishes setting up your account." };
  redirect("/");
}

export async function requestReset(_: FormState, f: FormData): Promise<FormState> {
  const p = email.safeParse(f.get("email"));
  if (!p.success) return { error: first(p.error) };
  await (await serverSupabase()).auth.resetPasswordForEmail(p.data, { redirectTo: `${site()}/auth/callback?next=/reset` });
  return { notice: "If that email has an account, a reset link is on its way. Open it in this browser." };
}

export async function setPassword(_: FormState, f: FormData): Promise<FormState> {
  const p = password.safeParse(f.get("password"));
  if (!p.success) return { error: first(p.error) };
  const { error } = await (await serverSupabase()).auth.updateUser({ password: p.data });
  if (error) return { error: error.message };
  redirect("/");
}

export async function createRoom(_: FormState, f: FormData): Promise<FormState> {
  const p = z.string().trim().min(1, "Give your room a name.").max(60, "That name is a little long.").safeParse(f.get("name"));
  if (!p.success) return { error: first(p.error) };
  const { data, error } = await (await serverSupabase()).rpc("create_room", { p_name: p.data });
  if (error) return { error: say(error.message) };
  redirect(`/room/${data}`);
}

/** The whole of her sign-up: open the link, type a name. */
export async function acceptInvite(token: string, _: FormState, f: FormData): Promise<FormState> {
  const returning = f.get("returning") === "1";
  const p = z.object({ name: returning ? z.string().optional() : name, avatar: z.string().max(24).default("moon"), zone }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: first(p.error) };
  const { db, user } = await currentUser();
  if (!user) {
    // Check the invitation before creating an account for it.
    const { data: invite } = await db.rpc("peek_invite", { p_token: token });
    if (!invite) return { error: MESSAGES.invite_invalid };
    const { error } = await db.auth.signInAnonymously({
      options: { data: { display_name: p.data.name || "Guest", avatar: p.data.avatar, time_zone: p.data.zone } },
    });
    if (error) return { error: "We could not set up your seat. Please try again." };
  }
  const { data: room, error } = await db.rpc("join_room", { p_token: token });
  if (error) return { error: say(error.message) };
  redirect(`/room/${room}`);
}

/** Turns a guest seat into a permanent account, so clearing cookies can never lose it. */
export async function secureSeat(_: FormState, f: FormData): Promise<FormState> {
  const p = z.object({ email, password }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: first(p.error) };
  const db = await serverSupabase();
  const { data, error } = await db.auth.updateUser({ email: p.data.email }, { emailRedirectTo: `${site()}/auth/callback?next=/reset` });
  if (error) return { error: error.code === "email_exists" ? "That email already has an account." : error.message };
  // Supabase only accepts a password once the email is confirmed; with confirmation on, /reset asks for it.
  if (data.user.new_email || !data.user.email) return { notice: "Open the link we just emailed you, in this browser, to choose your password." };
  const pw = await db.auth.updateUser({ password: p.data.password });
  if (pw.error) return { error: pw.error.message };
  return { notice: "Saved. You can now sign in from any device." };
}

export async function signOut() {
  await (await serverSupabase()).auth.signOut({ scope: "local" });
  redirect("/");
}
