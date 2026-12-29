import type { Metadata } from "next";
import { Plan } from "@/components/plan";
export const metadata: Metadata = { title: "Plan a night" };
export default function Page() { return <Plan />; }
