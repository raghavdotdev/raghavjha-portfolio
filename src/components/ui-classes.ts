const TONES = {
  primary: "bg-rose text-ink hover:bg-blush font-semibold shadow-[0_10px_40px_-10px_rgb(232_137_154/0.6)]",
  quiet: "bg-blush/10 text-cream hover:bg-blush/20 border border-blush/10",
  ghost: "text-ash hover:text-cream hover:bg-blush/10",
  danger: "bg-burgundy/40 text-blush hover:bg-burgundy border border-burgundy",
};
export type Tone = keyof typeof TONES;
export const btn = (tone: Tone = "primary", extra = "") =>
  `inline-flex items-center justify-center gap-2 rounded-full px-5 min-h-11 text-[0.95rem] whitespace-nowrap transition-colors duration-200 disabled:opacity-50 ${TONES[tone]} ${extra}`;
