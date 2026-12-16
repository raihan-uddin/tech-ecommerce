// A builder package's name, made by the server from the engine's answers, never from shopper
// text (security reviews of #594 and #597): the cart group header and the PDF quotation use it.
// The place words are the storefront's `builder.place_*` strings.

export const PLACE: Record<string, { en: string; bn: string }> = {
  home: { en: "Home / flat", bn: "বাসা / ফ্ল্যাট" },
  shop: { en: "Shop", bn: "দোকান" },
  office: { en: "Office", bn: "অফিস" },
  factory: { en: "Factory / building", bn: "কারখানা / গুদাম" },
  warehouse: { en: "Warehouse", bn: "গুদাম" },
  other: { en: "Other", bn: "অন্যান্য" },
};

/** "CCTV package · Home / flat · 4 cameras" / "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 4টি ক্যামেরা". */
export function packageLabel(answers: {
  place: string;
  cameras: { indoor: number; outdoor: number };
}): { en: string; bn: string } {
  const n = answers.cameras.indoor + answers.cameras.outdoor;
  const place = PLACE[answers.place] ?? PLACE.other!;
  return {
    en: `CCTV package · ${place.en} · ${n} ${n === 1 ? "camera" : "cameras"}`,
    bn: `সিসিটিভি প্যাকেজ · ${place.bn} · ${n}টি ক্যামেরা`,
  };
}
