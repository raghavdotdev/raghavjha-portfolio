import { Mark } from "./ui";

/** The door: one still from Charade (public domain) behind a single quiet panel. */
export function Front({ children, heading, sub }: { children: React.ReactNode; heading: string; sub?: string }) {
  return (
    <main className="relative grid min-h-dvh lg:grid-cols-[1.35fr_1fr]">
      <div className="absolute inset-0 bg-cover bg-[62%_center] lg:relative" style={{ backgroundImage: "url(/stills/charade-wide.webp)" }}>
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/70 to-wine/40 lg:bg-gradient-to-r lg:from-wine/30 lg:via-transparent lg:to-ink" />
        <div className="absolute inset-0 hidden bg-gradient-to-t from-ink/80 to-transparent to-45% lg:block" />
      </div>
      <div className="relative flex min-h-dvh flex-col justify-end px-6 pb-10 pt-24 sm:mx-auto sm:w-full sm:max-w-md lg:justify-center lg:py-16">
        <div className="mb-8 flex items-center gap-3"><Mark /><span className="font-title text-xl">Afterhours</span></div>
        <h1 className="text-4xl leading-[1.08] sm:text-5xl">{heading}</h1>
        {sub && <p className="mb-8 mt-4 text-lg text-ash">{sub}</p>}
        <div className={sub ? "" : "mt-8"}>{children}</div>
      </div>
    </main>
  );
}
