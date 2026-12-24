import type { Metadata, Viewport } from "next";
import { Schibsted_Grotesk, Shippori_Antique, Sometype_Mono } from "next/font/google";
import Link from "next/link";
import Sound from "@/components/Sound";
import Stage from "@/components/Stage";
import "./globals.css";

const display = Shippori_Antique({ weight: "400", subsets: ["latin"], variable: "--display" });
const text = Schibsted_Grotesk({ subsets: ["latin"], variable: "--text" });
const mono = Sometype_Mono({ subsets: ["latin"], variable: "--mono" });

export const metadata: Metadata = {
  metadataBase: new URL("https://goldseam.vercel.app"),
  title: { default: "Goldseam: bug fixes that come with proof", template: "%s | Goldseam" },
  description: "An agent that reads a GitHub issue, proves the bug exists, repairs it, and proves the repair.",
};
export const viewport: Viewport = { themeColor: "#9db3a8" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${mono.variable}`}>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <Stage />
        <header className="top">
          <Link href="/" className="brand">Goldseam</Link>
          <nav aria-label="Main">
            <Link href="/#runs">Runs</Link>
            <Link href="/#limits">Limits</Link>
            <a href="https://github.com/sheershh/goldseam">Source code</a>
            <Sound />
          </nav>
        </header>
        <main id="main">{children}</main>
      </body>
    </html>
  );
}
