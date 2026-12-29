import type { Metadata } from "next";
import { Theater } from "@/components/theater";
export const metadata: Metadata = { title: "In the theatre" };
export default function Page() { return <Theater />; }
