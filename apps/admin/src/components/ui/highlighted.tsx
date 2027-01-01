import { highlight } from "../../lib/ui.ts";

/** A label with the matched letters marked (combobox and ⌘K). */
export function Highlighted({
  text,
  ranges,
}: {
  text: string;
  ranges: readonly [number, number][];
}) {
  return (
    <>
      {highlight(text, ranges).map((part, i) =>
        part.hit ? (
          <mark
            key={i}
            className="rounded-xs bg-brand-primary-soft font-semibold text-brand-primary-text"
          >
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}
