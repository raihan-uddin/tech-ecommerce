/**
 * Words that belong to our working notes, never to text a shopper reads (#112): the ERP, "not
 * stated", confidence and guessing talk. Product text (short description, key specs, features)
 * is checked against this where it enters the repo (`copy.csv`) and where it is stored
 * (the client's research file, `research` in clients/<id>/import/import.json). Research `notes` are internal and not checked.
 *
 * Keep it narrow: customer-facing phrases such as "Ask our team to confirm the lens" are fine.
 */
export const INTERNAL_WORDING =
  /\bERP\b|not stated|\bassumed\b|\binferred\b|\bunverified\b|could not be (?:verified|confirmed)|(?:type|details|specs?) not (?:yet )?(?:confirmed|verified)|\bconfidence\b|check the label|\bper (?:the )?(?:item )?name\b|matched loosely|\bplaceholder\b|\bTBD\b|\(per (?:the )?(?:(?:model|product|item|shop) \w+|listing)\)|\bper the shop listing\b|\bseries feature\)/i;

/** Guesses written as facts: "most likely a 16TB model", "appears to be a Dahua". Research text only. */
export const HEDGED_GUESS =
  /\bmost likely\b|\bpresumably\b|\bappears to be\b|\bprobably\b|\(likely\b|\(from [A-Z0-9]|(?:from|per) (?:the )?model code|\bsuffix\b|\bsibling\b|code suggests/i;

/** The first internal wording found in `text`, or null. */
export function internalWording(text: string): string | null {
  return INTERNAL_WORDING.exec(text)?.[0] ?? null;
}
