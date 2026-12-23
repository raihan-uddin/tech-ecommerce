"use client";

// The Package Builder's GA4 events (issue 569, part C1), sent through track() so Consent Mode
// applies. Parameter shapes live in lib/analytics.ts.

import {
  builderPackageParams,
  builderShareParams,
  builderStartOnceKey,
  builderStartParams,
  builderStepParams,
  quotePdfParams,
  siteSurveyParams,
  type BuilderKind,
} from "../../lib/analytics.ts";
import { track } from "./track.ts";

/** First change on the builder or Quick quote; once a day per browser, so a reload is not a start. */
export function trackBuilderStart(kind: BuilderKind) {
  const day = new Date().toISOString().slice(0, 10);
  track("builder_start", builderStartParams(kind), builderStartOnceKey(kind, day));
}

export const trackBuilderStep = (step: number) => track("builder_step", builderStepParams(step));

export const trackBuilderAddToCart = (total: number, lines: number) =>
  track("builder_add_to_cart", builderPackageParams(total, lines));

export const trackQuotePdf = (total: number) => track("quote_pdf_download", quotePdfParams(total));

export const trackQuickQuoteComplete = (total: number, lines: number) =>
  track("quick_quote_complete", builderPackageParams(total, lines));

// Not wired yet: they wait for the share link (issue 600) and the site-survey request (issue 610).
export const trackShareLinkCreate = () => track("share_link_create", builderShareParams());
export const trackSiteSurveyRequest = () => track("site_survey_request", siteSurveyParams());
