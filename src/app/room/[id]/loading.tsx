import { Mark } from "@/components/ui";
export default function Loading() {
  return <div className="grid min-h-[70dvh] place-items-center" role="status" aria-label="Loading"><div className="breathe"><Mark size={44} /></div></div>;
}
