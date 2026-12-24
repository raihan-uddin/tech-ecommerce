import { powerCutWordings, safetyWordings } from "@technova/clients/safety-wording";
import type { Text } from "./i18n";

/** Links and page paths are not text a customer reads. */
const LINK = /(^|\s)\/\S*|https?:\/\/\S*/g;

/**
 * The warning for text that makes a safety promise ("fire doors", "fail-safe") or says what a lock
 * does in a power cut, naming the words, or null (issue 1881). Never a refusal: the shop may have
 * the maker's sheet. `core` is for the product's name and description, which are edited in
 * Medusa's own form, away from the warning.
 */
export function safetyNote(text: string, core = false): Text | null {
  const read = text.replace(LINK, "$1 ");
  const words = [...safetyWordings(read), ...powerCutWordings(read)]
    .map((w) => `“${w}”`)
    .join(", ");
  if (!words) return null;
  return {
    en: `${core ? "The English product name or description says" : "This text says"}: ${words}. Never promise that a lock or bracket is for fire doors or gives a safe way out. Say what a lock does in a power cut in plain words, and only if the maker's sheet for this model says so. You can still save.`,
    bn: `${core ? "পণ্যের ইংরেজি নাম বা বিবরণে আছে" : "এই লেখায় আছে"}: ${words}। কোনো লক বা ব্র্যাকেট আগুন ঠেকানোর দরজার (ফায়ার ডোর) জন্য, বা এটি থাকলে নিরাপদে বের হওয়া যায়, এমন কথা কখনো লিখবেন না। বিদ্যুৎ চলে গেলে লক কী করে, তা সহজ কথায় লিখুন, আর শুধু তখনই, যখন এই মডেলের নির্মাতার শিটে তা লেখা আছে। চাইলে এভাবেই সেভ করতে পারেন।`,
  };
}
