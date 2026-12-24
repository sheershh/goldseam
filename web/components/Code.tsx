/** Shows a diff or a file. Added and removed lines differ by sign and shade, not by colour alone. */
export function Diff({ text }: { text: string }) {
  const lines = text.split("\n").filter((l) => !/^(diff --git|index |--- |\+\+\+ )/.test(l));
  while (lines.length && !lines.at(-1)) lines.pop();
  return (
    <pre className="code" tabIndex={0}><code>
      {lines.map((l, i) => (
        <span key={i} className={l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("@@") ? "hunk" : undefined}>
          {l.startsWith("@@") ? (l.match(/@@.*@@ ?(.*)/)?.[1] || "…") : l || " "}{"\n"}
        </span>
      ))}
    </code></pre>
  );
}
export function Code({ text, max = 60 }: { text: string; max?: number }) {
  const lines = text.trimEnd().split("\n");
  return <pre className="code" tabIndex={0}><code>{lines.slice(0, max).join("\n")}{lines.length > max ? `\n… ${lines.length - max} more lines` : ""}</code></pre>;
}
