/**
 * Help Center search and which FAQ lines to show (#249, #527, #851). The FAQ is small, so the
 * page sends every visible entry and the browser filters it. A line that only mentions a
 * switched-off feature is left out of the HTML.
 */

export type HelpFlags = {
  /** Demand switch `notify_me`. On unless the shop set it false. */
  notify: boolean;
  /** Demand switch `product_requests`. On unless the shop set it false. */
  request: boolean;
  /** Theme flag `package_builder`. */
  builder: boolean;
  /** Theme flag `installation`. */
  installation: boolean;
  /** Client feature `emi`. */
  emi: boolean;
};

const NOTIFY = /notify me/i;
const REQUEST = /request this product/i;
const NOTIFY_BN = "স্টকে এলে জানান";
const REQUEST_BN = "পণ্যটির জন্য অনুরোধ";
const BUILDER = /package builder/i;
const BUILDER_BN = "প্যাকেজ বিল্ডার";
const EMI = /\bEMI\b/;
const EMI_BN = "ইএমআই";

/** Every word of `query` is in the question or the answer (English and বাংলা). */
export function faqMatches(question: string, answerHtml: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${question} ${answerHtml.replace(/<[^>]+>/g, " ")}`.toLowerCase();
  return words.every((word) => hay.includes(word));
}

/**
 * Hide a help-center answer when it mentions a feature that is off and does not also mention
 * one that is on. The short word জানান is not "notify me" (it appears in delivery answers).
 */
export function faqItemVisible(question: string, answerHtml: string, flags: HelpFlags): boolean {
  const text = `${question} ${answerHtml.replace(/<[^>]+>/g, " ")}`;
  const mentions: boolean[] = [];
  if (NOTIFY.test(text) || text.includes(NOTIFY_BN)) mentions.push(flags.notify);
  if (REQUEST.test(text) || text.includes(REQUEST_BN)) mentions.push(flags.request);
  if (mentions.length > 0 && mentions.every((on) => !on)) return false;
  if (!flags.builder && (BUILDER.test(text) || text.includes(BUILDER_BN))) return false;
  if (!flags.emi && (EMI.test(text) || text.includes(EMI_BN))) return false;
  return true;
}

export function helpPaymentsKey(emi: boolean): "payments" | "paymentsEmi" {
  return emi ? "paymentsEmi" : "payments";
}
export function helpPaymentsTextKey(emi: boolean): "paymentsText" | "paymentsEmiText" {
  return emi ? "paymentsEmiText" : "paymentsText";
}
export function helpSearchKey(emi: boolean): "searchPlaceholder" | "searchPlaceholderEmi" {
  return emi ? "searchPlaceholderEmi" : "searchPlaceholder";
}
export function helpBuilderKey(installation: boolean): "builder" | "builderNoInstall" {
  return installation ? "builder" : "builderNoInstall";
}
export function helpBuilderTextKey(installation: boolean): "builderText" | "builderNoInstallText" {
  return installation ? "builderText" : "builderNoInstallText";
}
