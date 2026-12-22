import { encodeState, type BuilderState } from "./state.ts";

// The builder's WhatsApp share (issue 1519): built from the state and the page's absolute URL, so
// it renders the same on the server and in the browser (no `window` during render).

/** The link to this package: the builder page's URL with its `?p=`, as the address bar shows it. */
export const builderLink = (pageUrl: string, state: BuilderState) =>
  `${pageUrl}?p=${encodeState(state)}`;

/** The shop's wa.me link with the message: the package lines, then the builder link. */
export const whatsappShareHref = (whatsapp: string, lines: readonly string[], link: string) =>
  `${whatsapp}?text=${encodeURIComponent([...lines, link].join("\n"))}`;
