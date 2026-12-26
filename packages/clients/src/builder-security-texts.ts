import type { L10n } from "./builder.ts";
import { t } from "./builder-parts.ts";

/**
 * Every sentence of the Security builder about getting out of a door, fire doors and what a lock
 * does in a power cut (issue 606), in English and Bangla: approved by the owner on 24 Dec 2026; a
 * change needs a new approval. Only the sentences are approved, not looser rules: a fire or escape
 * door still ends in "Ask an engineer". They never say that a door meets a fire or safety rule. Kept in one
 * list so none is missed; the option labels of the `lock_fail_mode` attribute go with it.
 */
export const SAFETY_TEXTS = {
  escape_door: t(
    "A lock on a door that people use to get out in a fire or emergency could shut them in. It must always be possible to open such a door from the inside. Have an engineer look at the door before you order.",
    "আগুন লাগলে বা জরুরি অবস্থায় যে দরজা দিয়ে মানুষ বের হয়, সেখানে লক থাকলে মানুষ ভেতরে আটকে পড়তে পারে। এমন দরজা সব সময় ভেতর থেকে খোলা যেতে হবে। অর্ডার করার আগে একজন ইঞ্জিনিয়ারকে দিয়ে দরজাটি দেখিয়ে নিন।",
  ),
  stays_locked: t(
    "With this lock, the door stays locked when the power is cut, so people could be shut in. Have an engineer look at the door before you order.",
    "এই লক লাগালে বিদ্যুৎ চলে গেলেও দরজা লক হয়েই থাকে, তাই মানুষ ভেতরে আটকে পড়তে পারে। অর্ডার করার আগে একজন ইঞ্জিনিয়ারকে দিয়ে দরজাটি দেখিয়ে নিন।",
  ),
  power_cut_unknown: t(
    "We do not have the maker's information on what this lock does when the power is cut. The door might stay locked and people could be shut in. Have an engineer look at the door before you order.",
    "বিদ্যুৎ চলে গেলে এই লক কী করে, সে বিষয়ে প্রস্তুতকারকের তথ্য আমাদের কাছে নেই। দরজা লক হয়েই থাকতে পারে এবং মানুষ ভেতরে আটকে পড়তে পারে। অর্ডার করার আগে একজন ইঞ্জিনিয়ারকে দিয়ে দরজাটি দেখিয়ে নিন।",
  ),
  no_exit_button: t(
    "This package has no button to open the door from the inside (exit button), so people could be shut in. Have an engineer look at the door before you order.",
    "ভেতর থেকে দরজা খোলার বাটন (এক্সিট বাটন) এই প্যাকেজে নেই, তাই মানুষ ভেতরে আটকে পড়তে পারে। অর্ডার করার আগে একজন ইঞ্জিনিয়ারকে দিয়ে দরজাটি দেখিয়ে নিন।",
  ),
  opens_in_power_cut: t(
    "According to the maker, this lock does not keep the door locked when the power is cut, so anyone could come in. This package has no backup battery to keep the lock working for a while.",
    "প্রস্তুতকারকের তথ্য অনুযায়ী, বিদ্যুৎ চলে গেলে এই লক দরজা লক করে রাখে না, তাই যে কেউ ভেতরে ঢুকতে পারে। লক কিছু সময় চালু রাখার ব্যাকআপ ব্যাটারি এই প্যাকেজে নেই।",
  ),
  opens_in_power_cut_battery: t(
    "When the power is cut, the backup battery keeps the door locked for a while, so people inside still need the exit button to get out. According to the maker, this lock does not keep the door locked once the battery runs out, so anyone could come in.",
    "বিদ্যুৎ চলে গেলে ব্যাকআপ ব্যাটারি দরজা কিছু সময় লক করে রাখে, তাই তখনও ভেতর থেকে বের হতে এক্সিট বাটন লাগবে। প্রস্তুতকারকের তথ্য অনুযায়ী, ব্যাটারি শেষ হলে এই লক দরজা লক করে রাখে না, তাই যে কেউ ভেতরে ঢুকতে পারে।",
  ),
} satisfies Record<string, L10n>;
