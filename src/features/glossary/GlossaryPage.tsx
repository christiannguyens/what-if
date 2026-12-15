import { GLOSSARY } from "../../lib/glossary";

export default function GlossaryPage() {
  const entries = Object.entries(GLOSSARY).sort(([, a], [, b]) => a.term.localeCompare(b.term));
  return (
    <div className="mx-auto max-w-3xl animate-fade-in">
      <h1 className="text-xl font-semibold">Glossary</h1>
      <p className="mt-1 text-[13px] text-muted">
        Plain-language meanings of the technical terms in WHAT IF?. Terms with a dotted underline elsewhere in the app show these definitions when you hover or focus them.
      </p>
      <dl className="mt-6 grid gap-3">
        {entries.map(([key, e]) => (
          <div key={key} id={key} className="rounded-md border border-line bg-surface px-4 py-3">
            <dt className="text-[13px] font-semibold text-fg">{e.term}</dt>
            <dd className="mt-1 text-[13px] leading-relaxed text-muted">
              {e.short}
              {"more" in e && e.more ? <span className="mt-1 block">{e.more}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
