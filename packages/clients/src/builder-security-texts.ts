import type { L10n } from "./builder.ts";
import { t } from "./builder-parts.ts";

/**
 * DRAFT: every sentence of the Security builder about getting out of a door, fire doors and what a
 * lock does in a power cut (issue 606). The shop's owner approves them, in English and Bangla,
 * before a customer sees one. They never say that a door meets a fire or safety rule. Kept in one
 * list so none is missed; the option labels of the `lock_fail_mode` attribute go with it.
 */
export const SAFETY_TEXTS = {
  escape_door: t(
    "People must always be able to open a fire or escape door from the inside. Ask an engineer to check the door before you order.",
    "অগ্নিনির্গমন বা জরুরি বের হওয়ার দরজা ভেতর থেকে সব সময় খোলা যেতে হবে। অর্ডারের আগে একজন ইঞ্জিনিয়ারকে দিয়ে দরজাটি দেখিয়ে নিন।",
  ),
  stays_locked: t(
    "This lock stays locked when the power is cut, so people could be shut in. Ask an engineer.",
    "বিদ্যুৎ চলে গেলে এই লক বন্ধই থাকে, তাই কেউ ভেতরে আটকে যেতে পারেন। একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।",
  ),
  power_cut_unknown: t(
    "We do not have the maker's information on what this lock does when the power is cut. Ask an engineer.",
    "বিদ্যুৎ চলে গেলে এই লক কী করে, সে বিষয়ে প্রস্তুতকারকের তথ্য আমাদের কাছে নেই। একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।",
  ),
  no_exit_button: t(
    "This package has no exit button, so people might not be able to open the door from the inside. Ask an engineer.",
    "এই প্যাকেজে এক্সিট বাটন নেই, তাই ভেতর থেকে দরজা খোলা না-ও যেতে পারে। একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।",
  ),
  opens_in_power_cut: t(
    "The door is not locked when the power is cut. A backup battery keeps the lock working for a while.",
    "বিদ্যুৎ চলে গেলে দরজা লক থাকে না। ব্যাকআপ ব্যাটারি থাকলে লক কিছু সময় কাজ করে।",
  ),
  opens_in_power_cut_battery: t(
    "The backup battery keeps the lock working for a while when the power is cut. After that the door is not locked.",
    "বিদ্যুৎ চলে গেলে ব্যাকআপ ব্যাটারিতে লক কিছু সময় কাজ করে। এরপর দরজা আর লক থাকে না।",
  ),
} satisfies Record<string, L10n>;
