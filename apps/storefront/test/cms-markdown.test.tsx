import { listClients } from "@technova/clients";
import { marked } from "marked";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// The text of info pages, FAQ answers and the home page's questions is plain Markdown (issue 586):
// HTML is shown as text, links and pictures go to allowed places only.

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
  getMessages: async () => ({}),
  setRequestLocale: () => {},
}));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), permanentRedirect: vi.fn() }));
vi.mock("../src/components/content/ContactForm.tsx", () => ({ ContactForm: () => null }));
vi.mock("../src/lib/data/settings.ts", async (original) => ({
  ...(await original<object>()),
  getBusinessSettings: async () => null,
  getStorefrontSettings: async () => null,
}));
vi.mock("../src/lib/data/cms-pages.ts", () => ({
  unpublishedPages: async () => [],
  contentNav: async () => [],
  resolveContentPage: vi.fn(),
}));

const { contentRoute } = await import("../src/components/content/ContentPage.tsx");
const { renderContent, renderFaq } = await import("../src/lib/content.ts");
const { loadContent } = await import("../src/lib/site-load.ts");

afterEach(() => vi.unstubAllEnvs());

const TEXT = [
  "<img src=x onerror=alert(1)>",
  "Before <script>alert(1)</script> after <pre><img/src=x onerror=alert(2)></pre>",
  "[one](javascript:alert(1)) [two](JaVaScRiPt&#58;alert(1)) [three](data:text/html,x) [four](//evil.test)",
  '<form action="https://evil.test"><input name="q"></form>',
  "![a photo](https://evil.test/x.png) ![b](data:image/png;base64,AAAA)",
  "[shop](/delivery) [web](https://example.com/?a=1&b=2) [mail](mailto:a@example.test) [call](tel:16000) [part](#refund)",
].join("\n\n");

/** Only the tags that Markdown itself makes, and none of the refused addresses in one. */
function check(html: string) {
  const text = html.slice(html.indexOf("&#60;img"));
  expect(text).toContain("&#60;img src=x onerror=alert(1)&#62;");
  expect(text).toContain("&#60;script&#62;");
  expect(text).not.toMatch(/<(?:img|script|form|input|pre)\b/i);
  for (const tag of html.match(/<[^>]*>/g)!) expect(tag).not.toMatch(/javascript|data:text|evil/i);
  expect(text).toMatch(/one two three four/);
  expect(text).toMatch(/a photo b/);
  for (const href of ["/delivery", "mailto:a@example.test", "tel:16000", "#refund"])
    expect(text).toContain(`<a href="${href}">`);
  expect(text).toContain('<a href="https://example.com/?a=1&amp;b=2">');
}

const view = (pageType: "info" | "policy" | "faq", body: string) => ({
  title: "Page",
  pageType,
  body,
  sections: pageType === "policy" ? [{ heading: "One", body: TEXT }] : [],
});
async function page(slug: "terms" | "delivery" | "faq", cms: ReturnType<typeof view>) {
  const resolve = async () => ({ outcome: "cms", view: cms }) as never;
  const { ContentRoutePage } = contentRoute(slug, resolve);
  return renderToStaticMarkup(
    await ContentRoutePage({ params: Promise.resolve({ locale: "en" }) }),
  );
}

describe("text from the CMS is plain Markdown", () => {
  it("on an info page, in its body and in a policy's section", async () => {
    check(await page("delivery", view("info", TEXT)));
    check(await page("terms", view("policy", "")));
  });

  it("in the FAQ's intro and in an answer", async () => {
    const answer = `## Topic\n\n### Question?\n\n${TEXT}`;
    check(await page("faq", view("faq", answer)));
    check(await page("faq", view("faq", `${TEXT}\n\n## T\n\n### Q?\n\nYes.`)));
  });

  it("on the home page, which shows the FAQ's first questions", () => {
    const doc = { title: "FAQ", status: "approved", body: `## T\n\n### Q?\n\n${TEXT}` };
    check(renderFaq(doc, {}, []).groups[0]!.items[0]!.answerHtml);
  });

  it("a picture from this site or the CMS's own media address stays", () => {
    vi.stubEnv("PAYLOAD_S3_FILE_URL", "https://media.example.test");
    const html = (body: string) => renderContent({ title: "", status: "approved", body }, {}, []);
    expect(html("![x](/logo.png)")).toContain('<img src="/logo.png" alt="x">');
    expect(html("![x](https://media.example.test/a.png)")).toContain("<img src=");
    expect(html("![x](https://other.example.test/a.png)")).not.toContain("<img");
  });

  it("an address that only looks like a path on this site is refused", () => {
    const html = (body: string) => renderContent({ title: "", status: "approved", body }, {}, []);
    for (const start of ["/&#47;", "/&#x2F;", "/&sol;", "/&bsol;", "/&#9;/", "/&Tab;/", "/\\\\"]) {
      const out = html(`![x](${start}evil.test/a.png) [y](${start}evil.test/b)`);
      expect(out, start).not.toMatch(/<img|<a /);
      expect(out).toContain("x y");
    }
    const plain = html("![x](/a.png?a=1&b=2) [y](/s?a=1&b=2)");
    expect(plain).toMatch(/<img .*<a /);
  });
});

describe("the clients' own page files", () => {
  it("look exactly as with marked's own renderer", () => {
    let pages = 0;
    for (const client of listClients()) {
      for (const [slug, locales] of Object.entries(loadContent(client))) {
        for (const [locale, doc] of Object.entries(locales)) {
          // The map link: a setting (contentValues lets only http(s) through).
          const body = doc!.body.replaceAll("{{address.mapUrl}}", "https://maps.example.test/?q=1");
          const plain = marked.parse(body.replace(/^(##.*?)\s*\{#[\w-]+\}$/gm, "$1"), {
            async: false,
          });
          const ours = renderContent(
            { ...doc!, body },
            {
              // Lines with an empty setting would be left out on both sides alike.
              ...Object.fromEntries(
                [...body.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => [m[1]!, `@@${m[1]}@@`]),
              ),
            },
            [],
          )
            .replace(/<h(\d) id="[\w-]+">/g, "<h$1>")
            .replace(/@@([\w.]+)@@/g, "{{$1}}");
          expect(ours, `${client}/${slug}.${locale}`).toBe(plain);
          pages += 1;
        }
      }
    }
    expect(pages).toBeGreaterThan(20);
  });
});
