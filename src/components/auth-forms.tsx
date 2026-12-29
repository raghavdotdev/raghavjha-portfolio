"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { acceptInvite, createRoom, requestReset, setPassword, signIn, signUp, type FormState } from "@/app/actions";
import { Avatar, AVATARS, Button } from "./ui";

export function Zone() {
  // Filled in by the browser; the server validates it.
  return <input type="hidden" name="zone" ref={(el) => { if (el) el.value = Intl.DateTimeFormat().resolvedOptions().timeZone; }} />;
}
export function Status({ state }: { state: FormState }) {
  if (!state) return null;
  return <p role={state.error ? "alert" : "status"} className={`rounded-xl px-4 py-3 text-sm ${state.error ? "bg-burgundy/35 text-blush" : "bg-blush/10 text-cream"}`}>{state.error ?? state.notice}</p>;
}
export function Field({ label, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block"><span className="mb-1.5 block text-sm text-ash">{label}</span><input {...p} className="field" /></label>;
}

export function SignInForm({ linkError }: { linkError?: boolean }) {
  const [mode, setMode] = useState<"in" | "up" | "reset">("in");
  const [a, inAct, inBusy] = useActionState(signIn, linkError ? { error: "That link has expired or was opened in another browser. Sign in, or ask for a new one." } : null);
  const [b, upAct, upBusy] = useActionState(signUp, null);
  const [c, reAct, reBusy] = useActionState(requestReset, null);
  if (mode === "reset") return (
    <form action={reAct} className="space-y-4">
      <Field label="Email" name="email" type="email" autoComplete="email" required /><Status state={c} />
      <Button busy={reBusy} className="w-full">Send reset link</Button>
      <button type="button" onClick={() => setMode("in")} className="min-h-11 w-full text-sm text-ash hover:text-cream">Back to sign in</button>
    </form>
  );
  return (
    <form key={mode} action={mode === "in" ? inAct : upAct} className="space-y-4">
      {mode === "up" && <><Field label="Your name" name="name" autoComplete="given-name" maxLength={40} required /><Zone /></>}
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Field label="Password" name="password" type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={mode === "up" ? 8 : undefined} required />
      <Status state={mode === "in" ? a : b} />
      <Button busy={inBusy || upBusy} className="w-full">{mode === "in" ? "Sign in" : "Create account"}</Button>
      <div className="flex justify-between text-sm text-ash">
        <button type="button" onClick={() => setMode(mode === "in" ? "up" : "in")} className="min-h-11 hover:text-cream">{mode === "in" ? "Create an account" : "I have an account"}</button>
        {mode === "in" && <button type="button" onClick={() => setMode("reset")} className="min-h-11 hover:text-cream">Forgot password</button>}
      </div>
    </form>
  );
}

export function CreateRoomForm() {
  const [s, act, busy] = useActionState(createRoom, null);
  return (
    <form action={act} className="space-y-4">
      <Field label="Name your room" name="name" placeholder="Our midnight cinema" maxLength={60} required autoFocus /><Status state={s} />
      <Button busy={busy} className="w-full">Open the room</Button>
    </form>
  );
}

export function ResetForm() {
  const [s, act, busy] = useActionState(setPassword, null);
  return (
    <form action={act} className="space-y-4">
      <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} required /><Status state={s} />
      <Button busy={busy} className="w-full">Save password</Button>
    </form>
  );
}

export function AvatarPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <fieldset><legend className="mb-2 text-sm text-ash">Pick a face</legend>
      <div className="grid grid-cols-5 gap-2">
        {Object.entries(AVATARS).map(([id, a]) => (
          <label key={id} className="cursor-pointer" title={a.label}>
            <input type="radio" name="avatar" value={id} checked={value === id} onChange={() => onChange(id)} className="peer sr-only" />
            <span className="grid place-items-center rounded-2xl border border-transparent p-1.5 transition peer-checked:border-rose peer-checked:bg-rose/10 peer-focus-visible:outline-2 peer-focus-visible:outline-rose"><Avatar id={id} size={42} /><span className="sr-only">{a.label}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function JoinForm({ token, signedIn, guest }: { token: string; signedIn: boolean; guest: { name: string; avatar: string } | null }) {
  const [s, act, busy] = useActionState(acceptInvite.bind(null, token), null);
  const [avatar, setAvatar] = useState("flower");
  if (guest || signedIn) return (
    <form action={act} className="space-y-4">
      <input type="hidden" name="returning" value="1" /><Zone />
      {guest && <div className="flex items-center gap-3 rounded-2xl bg-blush/8 p-4"><Avatar id={guest.avatar} size={48} lit /><p>Welcome back, <strong>{guest.name}</strong>. Your seat is saved.</p></div>}
      <Status state={s} /><Button busy={busy} className="w-full">{guest ? `Continue as ${guest.name}` : "Take my seat"}</Button>
    </form>
  );
  return (
    <form action={act} className="space-y-5">
      <Field label="Your name" name="name" autoComplete="given-name" maxLength={40} required autoFocus />
      <AvatarPicker value={avatar} onChange={setAvatar} /><Zone /><Status state={s} />
      <Button busy={busy} className="w-full">Come in</Button>
      <p className="text-center text-sm text-smoke">No password, no app to install.</p>
    </form>
  );
}
export const HomeLink = () => <Link href="/" className="text-sm text-ash hover:text-cream">Back</Link>;
