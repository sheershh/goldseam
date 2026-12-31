import type { Metadata } from "next";
import Live from "@/components/Live";

export const metadata: Metadata = { title: "Live repair", robots: { index: false } };
export default async function LivePage({ params }: { params: Promise<{ id: string }> }) {
  return <Live id={(await params).id} />;
}
