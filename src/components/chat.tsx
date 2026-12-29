"use client";
import { SendHorizontal, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { timeIn } from "@/lib/format";
import { useRoom } from "./room-provider";
import { IconButton } from "./ui";

export const EMOJI = ["❤️", "😂", "😭", "😱", "🥹", "👏", "🔥", "🍿"];

export function Chat({ onClose }: { onClose?: () => void }) {
  const { messages, sendMessage, meId, me, partner, loadOlder } = useRoom();
  const [text, setText] = useState("");
  const [more, setMore] = useState(messages.length >= 40);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const last = messages[messages.length - 1]?.id;
  useLayoutEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [last]);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (matchMedia("(pointer: fine)").matches && onClose) input.current?.focus(); }, [onClose]);

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setText("");
    if (!(await sendMessage(body))) setText(body);
    setBusy(false);
  }
  return (
    <section className="flex h-full flex-col" aria-label="Messages">
      <div className="flex items-center justify-between px-5 pb-2 pt-4"><h2 className="text-xl">{partner ? `You and ${partner.display_name}` : "Notes for later"}</h2>{onClose && <IconButton label="Close chat" onClick={onClose}><X size={19} /></IconButton>}</div>
      <div ref={list} className="flex-1 space-y-1 overflow-y-auto overscroll-contain px-5 py-2" role="log">
        {more && <button onClick={async () => setMore(await loadOlder())} className="mx-auto block min-h-11 text-sm text-ash hover:text-cream">Earlier messages</button>}
        {!messages.length && <p className="pt-10 text-center text-ash">Say something first.</p>}
        {messages.map((m, i) => {
          const mine = m.user_id === meId;
          const gap = i === 0 || Date.parse(m.created_at) - Date.parse(messages[i - 1].created_at) > 600_000;
          return (
            <div key={m.id}>
              {gap && <p className="py-2 text-center text-xs text-smoke">{timeIn(me.time_zone, Date.parse(m.created_at))}</p>}
              <p className={`w-fit max-w-[82%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 leading-snug ${mine ? "ml-auto rounded-br-md bg-burgundy text-cream" : "rounded-bl-md bg-blush/12"}`}>{m.body}</p>
            </div>
          );
        })}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="flex items-end gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={1000} placeholder="Write a message" aria-label="Message"
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} className="field max-h-32 resize-none rounded-3xl" />
        <IconButton label="Send" type="submit" disabled={!text.trim()} className="bg-rose text-ink hover:bg-blush hover:text-ink disabled:opacity-40"><SendHorizontal size={18} /></IconButton>
      </form>
    </section>
  );
}
