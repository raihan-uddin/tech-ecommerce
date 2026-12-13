// /llms.txt (llmstxt.org): a short Markdown map of the shop for AI agents and crawlers. Built
// from the client's config and info pages only, so it needs no backend and is served static
// (issue 1098: the missing file fell through to a full 404 render that timed out).

export interface LlmsLink {
  title: string;
  url: string;
}

export interface LlmsTxt {
  name: string;
  summary: string;
  shop: LlmsLink[];
  /** The categories the shop features (client config), linked by handle. */
  categories: LlmsLink[];
  /** One plain line per showroom: name, address, city and phone, only what the config has. */
  showrooms: string[];
  info: LlmsLink[];
  sitemaps: LlmsLink[];
}

const list = (links: LlmsLink[]) => links.map((l) => `- [${l.title}](${l.url})`).join("\n");

export interface LlmsShowroom {
  name: string;
  street: string;
  locality: string;
  phone?: string | undefined;
}

/** "Showroom: Shop 1, Dhaka. Phone: 01700-000000": only the parts the config has. */
export function showroomLine(r: LlmsShowroom): string {
  const where = [r.street, r.locality].filter((x) => x.trim()).join(", ");
  const head = [r.name.trim(), where].filter(Boolean).join(": ");
  return r.phone?.trim() ? `${head}. Phone: ${r.phone.trim()}` : head;
}

/** Categories from the client's home config (hero slides first, then need and place tiles), once each. */
export function featuredCategories(
  home: {
    heroSlides: { category: string; tab: { en: string } }[];
    shopByNeed: { category: string; title: { en: string } }[];
    shopByPlace: { category: string; title: { en: string } }[];
  },
  origin: string,
  max = 8,
): LlmsLink[] {
  const seen = new Set<string>();
  const out: LlmsLink[] = [];
  for (const c of [
    ...home.heroSlides.map((h) => ({ handle: h.category, title: h.tab.en })),
    ...home.shopByNeed.map((h) => ({ handle: h.category, title: h.title.en })),
    ...home.shopByPlace.map((h) => ({ handle: h.category, title: h.title.en })),
  ]) {
    if (seen.has(c.handle) || !c.title.trim()) continue;
    seen.add(c.handle);
    out.push({ title: c.title, url: `${origin}/${c.handle}` });
  }
  return out.slice(0, max);
}

export function llmsTxt({
  name,
  summary,
  shop,
  categories,
  showrooms,
  info,
  sitemaps,
}: LlmsTxt): string {
  const links = (h: string, l: LlmsLink[]) => (l.length ? [`## ${h}\n\n${list(l)}`] : []);
  const showroomBlock = showrooms.length
    ? [`## Showroom\n\n${showrooms.map((l) => `- ${l}`).join("\n")}`]
    : [];
  return (
    [
      `# ${name}`,
      `> ${summary}`,
      ...links("Shop", shop),
      ...links("Categories", categories),
      ...showroomBlock,
      ...links("Help and policies", info),
      ...links("Sitemaps", sitemaps),
    ].join("\n\n") + "\n"
  );
}
