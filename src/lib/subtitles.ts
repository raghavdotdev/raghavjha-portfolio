/** Accepts .srt or .vtt text and returns WebVTT. */
export function toVtt(text: string) {
  const t = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (t.startsWith("WEBVTT")) return t + "\n";
  if (!/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(t)) throw new Error("That does not look like an .srt or .vtt file.");
  return "WEBVTT\n\n" + t.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, "$1.$2") + "\n";
}
