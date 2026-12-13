// The page a "gone" (410) address answers with (issue 517). Plain HTML built here, not a route:
// the proxy has to set a real 410 status, which a Next page cannot. Short, with a way back, and
// `noindex` so a search engine drops the address.

const TEXT = {
  en: {
    lang: "en",
    title: "This page has been removed",
    body: "The page you are looking for is gone for good.",
    home: "Go to the home page",
    search: "Search the shop",
  },
  bn: {
    lang: "bn",
    title: "এই পেজটি সরিয়ে ফেলা হয়েছে",
    body: "আপনি যে পেজটি খুঁজছেন সেটি আর নেই।",
    home: "হোম পেজে যান",
    search: "শপে খুঁজুন",
  },
} as const;

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Whether the request path is under the Bangla prefix. */
export const isBanglaPath = (pathname: string) => /^\/bn(?:\/|$)/i.test(pathname);

export function gonePageHtml(pathname: string, siteName: string): string {
  const bn = isBanglaPath(pathname);
  const t = bn ? TEXT.bn : TEXT.en;
  const base = bn ? "/bn" : "";
  return `<!doctype html>
<html lang="${t.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(t.title)} | ${esc(siteName)}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;font-family:system-ui,sans-serif;line-height:1.5;text-align:center}
main{max-width:32rem}
h1{font-size:1.5rem;margin:0 0 .5rem}
p{margin:0 0 1.5rem}
a{display:inline-block;min-height:44px;margin:.25rem;padding:.6rem 1rem;border:1px solid currentColor;border-radius:.5rem;color:inherit;text-decoration:none}
</style>
</head>
<body>
<main>
<h1>${esc(t.title)}</h1>
<p>${esc(t.body)}</p>
<a href="${base || "/"}">${esc(t.home)}</a>
<a href="${base}/search">${esc(t.search)}</a>
</main>
</body>
</html>
`;
}
