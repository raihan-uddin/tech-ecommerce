import axe from "axe-core";

/** Run axe on a rendered container; returns violation ids (colour contrast is checked in @technova/tokens). */
export async function axeViolations(container: Element): Promise<string[]> {
  const res = await axe.run(container, {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  return res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`);
}
