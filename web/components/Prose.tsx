import { Code } from "./Code";

/** The model's own words. It writes light markdown, of which only code is worth keeping. */
export default function Prose({ text }: { text: string }) {
  return text.split(/```\w*\n?/).map((part, i) =>
    i % 2 ? <Code key={i} text={part} /> : part.trim() && (
      <p key={i}>{part.trim().split("`").map((s, n) => (n % 2 ? <code key={n}>{s}</code> : s.replace(/\*\*?/g, "")))}</p>
    ),
  );
}
