import type { OrderInstallation } from "../../lib/order-installation";
import type { Text } from "./i18n";
import { formatTaka } from "./money";

/** What staff read about a package's installation (issue 2106). */
export function installationText({ price, amount }: OrderInstallation): Text {
  if (price === "phone") {
    return {
      en: "Confirm the price with the customer by phone",
      bn: "দাম গ্রাহকের সাথে ফোনে নিশ্চিত করতে হবে",
    };
  }
  if (price === "survey") {
    return {
      en: "Give the customer the price after a site survey",
      bn: "সাইট সার্ভের পর গ্রাহককে দাম জানাতে হবে",
    };
  }
  const taka = amount === null ? "" : `: ${formatTaka(amount)}`;
  return {
    en: `The customer pays at the installation${taka}`,
    bn: `ইনস্টলেশনের সময় গ্রাহক পেমেন্ট করবেন${taka}`,
  };
}
