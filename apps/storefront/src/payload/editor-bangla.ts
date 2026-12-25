// Bangla for the text editor of an article (issue 1804): Payload's editor has none, and shows the name
// of the text instead. One entry for each text of the editor features that are switched on;
// test/cms-admin-text.test.ts fails when one is missing (a new feature, a Payload update).
export const editorBangla = {
  align: {
    alignCenterLabel: "মাঝখানে সাজান",
    alignJustifyLabel: "দুই পাশ সমান করুন",
    alignLeftLabel: "বামে সাজান",
    alignRightLabel: "ডানে সাজান",
  },
  blockquote: { label: "উদ্ধৃতি" },
  checklist: { label: "টিক দেওয়ার তালিকা" },
  general: {
    placeholder: "লেখা শুরু করুন, অথবা কমান্ডের জন্য '/' চাপুন…",
    slashMenuBasicGroupLabel: "সাধারণ",
    slashMenuListGroupLabel: "তালিকা",
    toolbarItemsActive: "{{count}}টি চালু",
  },
  heading: { label: "শিরোনাম {{headingLevel}}" },
  horizontalRule: { label: "আড়াআড়ি দাগ" },
  indent: { decreaseLabel: "বামে সরান", increaseLabel: "ডানে সরান" },
  link: { label: "লিংক", loadingWithEllipsis: "লোড হচ্ছে…" },
  orderedList: { label: "নম্বর দেওয়া তালিকা" },
  paragraph: { label: "প্যারাগ্রাফ", label2: "সাধারণ লেখা" },
  unorderedList: { label: "পয়েন্টের তালিকা" },
  upload: { label: "ছবি" },
};
