"use client";

// The Package Builder's GA4 events (issue 569, part C1), sent through track() so Consent Mode
// applies. Parameter shapes live in lib/analytics.ts. The same moments are counted by the shop's
// own anonymous counter (builder-metrics.ts), which keeps no identifier and needs no consent.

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
import { readConsent } from "../../lib/consent.ts";
import { dhakaToday } from "../../lib/demand.ts";
import { countBuilder, countBuilderStep } from "./builder-metrics.ts";
import { track } from "./track.ts";

function consented(): boolean {
  try {
    return readConsent(window.localStorage) === "granted";
  } catch {
    // Storage blocked: no choice was saved.
    return false;
  }
}

/** The starts this page load has sent, so the same one is never sent twice without storage. */
const started = new Set<string>();

/**
 * First change on the builder or Quick quote, once a day (Dhaka) per browser and kind. Only a
 * shopper who accepted analytics gets the day's key kept in `tn_ga_once`, so a reload is not a
 * start (issue 1597). Without consent storage is neither read nor written: once per page load.
 */
export function trackBuilderStart(kind: BuilderKind) {
  countBuilder(kind, "start");
  const key = builderStartOnceKey(kind, dhakaToday());
  if (started.has(key)) return;
  started.add(key);
  track("builder_start", builderStartParams(kind), consented() ? key : undefined);
}

export const trackBuilderStep = (step: number) => {
  countBuilderStep(step);
  track("builder_step", builderStepParams(step));
};

export const trackBuilderAddToCart = (total: number, lines: number) =>
  track("builder_add_to_cart", builderPackageParams(total, lines));

export const trackQuotePdf = (total: number) => {
  countBuilder("cctv", "quote_pdf");
  track("quote_pdf_download", quotePdfParams(total));
};

export const trackQuickQuoteComplete = (total: number, lines: number) => {
  countBuilder("quick_quote", "complete");
  track("quick_quote_complete", builderPackageParams(total, lines));
};

/** "Save & share link" copied the package's link (the builder's own URL until issue 600). */
export const trackShareLinkCreate = () => track("share_link_create", builderShareParams());
/** A "Book site survey" request was sent (issue 610). */
export const trackSiteSurveyRequest = () => track("site_survey_request", siteSurveyParams());
