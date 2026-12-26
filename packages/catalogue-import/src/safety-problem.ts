import { safetyWordings } from "@technova/clients/safety-wording";

/** What to tell the person whose text is refused, or null when `text` makes no safety promise. */
export function safetyProblem(field: string, text: string): string | null {
  const words = safetyWordings(text);
  if (!words.length) return null;
  return `${field} says ${words.map((w) => `"${w}"`).join(", ")}. Take out the words about fire doors, emergency exits or fail-safe. Say what the lock does in a power cut only if the maker states it (#1874)`;
}
