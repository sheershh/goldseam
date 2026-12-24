import Link from "next/link";
import { conclusion, type Summary } from "@/lib/run";

export default function Shelf({ runs }: { runs: Summary[] }) {
  return (
    <ul className="bowls">
      {runs.map((r) => {
        const c = conclusion(r);
        return (
          <li key={r.id}>
            <Link href={`/runs/${r.id}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/bowls/${r.id}.webp`} alt="" width={360} height={300} loading="lazy" />
              <span className="name">{r.repo.split("/")[1]} #{r.number}</span>
              <span className="title">{r.title}</span>
              <span className={c.mended ? "state good" : "state"}>{c.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
