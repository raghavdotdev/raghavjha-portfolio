import { ExternalLink } from "lucide-react";
import { btn } from "./ui-classes";

/** Links out only. Stremio plays in its own app and never feeds the shared player. */
export function StremioPanel() {
  return (
    <>
      <h3 className="mb-1 text-lg">Stremio</h3>
      <p className="text-ash">Opens as a separate app. What you play there is not synced here and does not count towards your data total, but you can stay on the call and chat while you watch.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <a href="stremio:///board" className={btn("quiet")}>Open Stremio app</a>
        <a href="https://web.stremio.com/" target="_blank" rel="noopener noreferrer" className={btn("ghost")}>Stremio on the web <ExternalLink size={16} aria-hidden /></a>
      </div>
    </>
  );
}
