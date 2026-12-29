"use client";
import { Captions } from "lucide-react";
import { useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { toVtt } from "@/lib/subtitles";
import type { Source } from "@/lib/types";
import { useRoom } from "./room-provider";
import { Button } from "./ui";

export function SubtitleUpload({ source, onAdded }: { source: Source; onAdded?: () => void }) {
  const { room, toast } = useRoom();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function add(f: File) {
    setBusy(true);
    try {
      if (f.size > 550_000) throw new Error("That subtitle file is too large.");
      const vtt = toVtt(await f.text());
      const { error } = await supabase().from("subtitle_tracks").insert({ source_id: source.id, room_id: room.id, label: f.name.replace(/\.(srt|vtt)$/i, "").slice(0, 60) || "Subtitles", vtt });
      if (error) throw new Error("The subtitles could not be saved.");
      toast("Subtitles added for both of you."); onAdded?.();
    } catch (e) { toast((e as Error).message, "bad"); }
    setBusy(false);
  }
  return <><input ref={input} type="file" accept=".srt,.vtt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void add(f); e.target.value = ""; }} /><Button tone="ghost" busy={busy} onClick={() => input.current?.click()}><Captions size={18} />Add subtitles</Button></>;
}
