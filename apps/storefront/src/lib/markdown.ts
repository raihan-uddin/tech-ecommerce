import { Marked } from "marked";
import { safePublicHref } from "./cms/article.ts";
import { allowedMediaUrl } from "./cms/media-url.ts";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "/&#47;other.site" and "/\\other.site": a path here, but the browser reads "//other.site". */
const hiddenHost = (href: string) => /^\/(?:&(?:#|[a-z]+;)|\\)/i.test(href);

/** A web address or a path on this site, an email or phone link, or a section of the same page. */
const allowedHref = (href: string) =>
  /^(?:mailto|tel):/i.test(href) ||
  /^#[\w-]*$/.test(href) ||
  (safePublicHref(href) !== null && !hiddenHost(href));

/**
 * The one Markdown renderer for page and FAQ text, from the client's files and from the CMS (issue
 * 586): plain Markdown only. HTML in the text is shown as text, a link to anything else keeps its
 * words, a picture from another place its description.
 *
 * A `##` heading may end in `{#anchor}` (issue 1549) to get a stable id, the same in every
 * language, so other pages can link to a section (checkout -> warranty#refund).
 */
export const pageMarked = new Marked({
  renderer: {
    heading({ tokens, depth }) {
      const inline = this.parser.parseInline(tokens);
      const m = /^(.*?)\s*\{#([a-z][a-z0-9-]*)\}$/.exec(inline);
      if (!m) return `<h${depth}>${inline}</h${depth}>\n`;
      return `<h${depth} id="${m[2]}">${m[1]}</h${depth}>\n`;
    },
    html({ text, block }) {
      return block ? `<p>${escapeHtml(text.trim())}</p>\n` : escapeHtml(text);
    },
    // marked leaves text between tags such as <pre> and <script> as it is.
    // `false` = as marked itself does it.
    text(token) {
      return "escaped" in token && token.escaped && !("tokens" in token && token.tokens)
        ? escapeHtml(token.text)
        : false;
    },
    link({ href, tokens }) {
      return allowedHref(href) ? false : this.parser.parseInline(tokens);
    },
    image({ href, text }) {
      return allowedMediaUrl(href) && !hiddenHost(href) ? false : escapeHtml(text);
    },
  },
});
