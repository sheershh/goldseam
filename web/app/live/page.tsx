import { Suspense } from "react";
import Live from "@/components/Live";

export const metadata = { title: "Live run" };
export default function LivePage() {
  return <Suspense><Live /></Suspense>;
}
