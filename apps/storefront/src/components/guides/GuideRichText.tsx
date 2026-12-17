import { RichText, type JSXConvertersFunction } from "@payloadcms/richtext-lexical/react";
import {
  articleHeadings,
  internalGuideHref,
  safePublicHref,
  tocHeading,
} from "../../lib/cms/article.ts";
import { allowedMediaUrl } from "../../lib/cms/media-url.ts";

// Payload's serializer. A body h1 becomes an h2. Links are http(s) or a site path.
// An upload is shown only when its URL is on the media bucket. Inline product blocks
// (phase 2) have no converter, so they render as nothing.

const PROSE =
  "flex flex-col gap-4 text-body text-fg-primary [&_a]:text-brand-primary-text [&_a]:underline [&_ol]:list-decimal [&_ol]:ps-5 [&_table]:w-full [&_td]:border-b [&_td]:border-line-default [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-start [&_ul]:list-disc [&_ul]:ps-5";

const HEADING_TAG = {
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
} as const;

function linkProps(node: { fields?: { url?: unknown; newTab?: unknown } }) {
  const href = internalGuideHref(node) ?? safePublicHref(node.fields?.url);
  if (!href) return null;
  return node.fields?.newTab === true
    ? { href, target: "_blank" as const, rel: "noopener noreferrer" }
    : { href };
}

function uploadDoc(node: { value?: unknown; fields?: { alt?: unknown } }) {
  if (!node.value || typeof node.value !== "object") return null;
  const doc = node.value as {
    url?: unknown;
    alt?: unknown;
    mimeType?: unknown;
    filename?: unknown;
  };
  if (typeof doc.url !== "string" || !allowedMediaUrl(doc.url)) return null;
  const alt =
    (typeof node.fields?.alt === "string" && node.fields.alt) ||
    (typeof doc.alt === "string" && doc.alt) ||
    "";
  return {
    url: doc.url,
    alt,
    mime: typeof doc.mimeType === "string" ? doc.mimeType : "",
    name: typeof doc.filename === "string" ? doc.filename : doc.url,
  };
}

export function GuideRichText({ body }: { body: unknown }) {
  const headings = articleHeadings(body);
  let cursor = 0;
  const converters: JSXConvertersFunction = ({ defaultConverters }) => ({
    ...defaultConverters,
    heading: ({ node, nodesToJSX }) => {
      const raw = node.tag === "h1" ? "h2" : node.tag;
      const Tag = raw in HEADING_TAG ? HEADING_TAG[raw as keyof typeof HEADING_TAG] : "h2";
      const id = tocHeading(node) ? headings[cursor++]?.id : undefined;
      return (
        <Tag id={id} className="scroll-mt-24 text-h3 text-fg-primary">
          {nodesToJSX({ nodes: node.children })}
        </Tag>
      );
    },
    link: ({ node, nodesToJSX }) => {
      const children = nodesToJSX({ nodes: node.children });
      const props = linkProps(node);
      return props ? <a {...props}>{children}</a> : <span>{children}</span>;
    },
    autolink: ({ node, nodesToJSX }) => {
      const children = nodesToJSX({ nodes: node.children });
      const href = safePublicHref(node.fields?.url);
      return href ? <a href={href}>{children}</a> : <span>{children}</span>;
    },
    upload: ({ node }) => {
      const file = uploadDoc(node);
      if (!file) return null;
      if (file.mime && !file.mime.startsWith("image/")) {
        return (
          <a href={file.url} rel="noopener noreferrer">
            {file.name}
          </a>
        );
      }
      return <img src={file.url} alt={file.alt} className="h-auto max-w-full rounded-lg" />;
    },
  });
  if (!body || typeof body !== "object") return null;
  return (
    <div className={PROSE}>
      <RichText converters={converters} data={body as never} disableContainer />
    </div>
  );
}
