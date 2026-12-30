"use client";
import { useEffect, useState } from "react";
import { isDownloadError } from "@/lib/recover";
import { btn } from "@/components/ui-classes";
import "./globals.css";

export default function GlobalError({ error }: { error: unknown }) {
  const download = isDownloadError(error);
  const [retrying, setRetrying] = useState(download);
  useEffect(() => {
    if (download && !window.__recover?.()) setTimeout(() => setRetrying(false), 0);
  }, [download]);
  return (
    <html lang="en" className="antialiased">
      <body className="font-sans">
        <title>Afterhours</title>
        <main className="grid min-h-dvh place-items-center p-6 text-center">
          {retrying ? <p role="status" className="text-lg text-ash">The connection dropped. Reconnecting…</p> : (
            <div>
              <h1 className="text-4xl">This page did not load.</h1>
              <p className="mt-3 text-ash">{download ? "Check your connection, then try again." : "Something went wrong on our side. Your room is safe."}</p>
              <button onClick={() => location.reload()} className={btn("primary", "mt-6")}>Reload</button>
            </div>
          )}
        </main>
      </body>
    </html>
  );
}
