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
  info: LlmsLink[];
  sitemaps: LlmsLink[];
}

const list = (links: LlmsLink[]) => links.map((l) => `- [${l.title}](${l.url})`).join("\n");

export function llmsTxt({ name, summary, shop, info, sitemaps }: LlmsTxt): string {
  const sections: [string, LlmsLink[]][] = [
    ["Shop", shop],
    ["Help and policies", info],
    ["Sitemaps", sitemaps],
  ];
  return (
    [
      `# ${name}`,
      `> ${summary}`,
      ...sections
        .filter(([, links]) => links.length)
        .map(([h, links]) => `## ${h}\n\n${list(links)}`),
    ].join("\n\n") + "\n"
  );
}
