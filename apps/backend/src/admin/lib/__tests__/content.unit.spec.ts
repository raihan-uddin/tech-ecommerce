import {
  brandFormFrom,
  brandPatch,
  CONTENT_LIMITS,
  categoryFormFrom,
  categoryPatch,
  changedKeys,
  contentErrors,
  emptyFaq,
  emptySeries,
  lengthCheck,
  lengthNote,
  linesOf,
  noindexFromMetadata,
  productContentFormFrom,
  productContentPatch,
  productDetailsFormFrom,
  productDetailsPatch,
  SEO_LENGTHS,
  seoTextFromMetadata,
  serpCut,
  serpUrl,
  specsOf,
} from "../content";

describe("SEO overrides form", () => {
  it("reads metadata safely: only strings, missing keys are empty", () => {
    expect(seoTextFromMetadata(null)).toEqual({
      seo_title: "",
      seo_title_bn: "",
      seo_description: "",
      seo_description_bn: "",
      og_image: "",
    });
    expect(seoTextFromMetadata({ seo_title: "T", og_image: 5 })).toMatchObject({
      seo_title: "T",
      og_image: "",
    });
    expect(noindexFromMetadata({ seo_noindex: true })).toBe(true);
    expect(noindexFromMetadata({ seo_noindex: "true" })).toBe(false);
  });

  it("sends only the changed keys; null when nothing changed", () => {
    const saved = seoTextFromMetadata({ seo_title: "Old" });
    expect(changedKeys(saved, saved)).toBeNull();
    expect(changedKeys(saved, { ...saved, seo_title: "", og_image: "/media/a.jpg" })).toEqual({
      seo_title: "",
      og_image: "/media/a.jpg",
    });
  });

  it("marks what the server would refuse, in English and Bangla", () => {
    const errors = contentErrors("product_seo", {
      seo_title: "x".repeat(121),
      seo_description: "<b>Best</b>",
      og_image: "http://cdn.example.com/a.jpg",
    });
    expect(errors.seo_title!.en).toBe("Too long: use up to 120 characters");
    expect(errors.seo_description!.en).toContain("Plain text only");
    expect(errors.og_image!.en).toContain("https://");
    for (const e of Object.values(errors)) expect(e.bn).not.toBe(e.en);
    expect(contentErrors("product_seo", { seo_title: "Fine" })).toEqual({});
  });
});

describe("category page text form", () => {
  const category = {
    description: "Intro",
    metadata: {
      icon: "camera",
      note: "Note",
      bottom_heading: { en: "About", bn: "" },
      bottom_text: { en: "Text", bn: "" },
      faqs: [{ q: { en: "Q", bn: "" }, a: { en: "A" } }, "junk"],
    },
  };

  it("reads the keys the storefront reads, safely", () => {
    const form = categoryFormFrom(category);
    expect(form).toMatchObject({
      note: "Note",
      note_bn: "",
      description: "Intro",
      description_bn: "",
      bottom_heading: { en: "About", bn: "" },
      seo_title: "",
    });
    expect(form.faqs).toEqual([{ q: { en: "Q", bn: "" }, a: { en: "A", bn: "" } }]);
    expect(categoryFormFrom({}).faqs).toEqual([]);
  });

  it("menu icon and group (issue 1118): an imported one-string group reads as the English one", () => {
    const form = categoryFormFrom(category);
    expect(form).toMatchObject({ icon: "camera", menu_group: { en: "", bn: "" }, featured: false });
    expect(categoryFormFrom({ metadata: { featured: true } }).featured).toBe(true);
    expect(categoryPatch(form, { ...form, featured: true })).toEqual({ featured: true });
    const imported = categoryFormFrom({ metadata: { menu_group: "By type" } });
    expect(imported.menu_group).toEqual({ en: "By type", bn: "" });
    expect(categoryPatch(imported, imported)).toBeNull();
    const patch = categoryPatch(form, { ...form, icon: "", menu_group: { en: "By type", bn: "" } });
    expect(patch).toEqual({ icon: "", menu_group: { en: "By type", bn: "" } });
    expect(contentErrors("category", patch)).toEqual({});
    expect(contentErrors("category", { icon: "Not An Icon" }).icon!.en).toContain("Pick an icon");
  });

  it("sends changed keys only; blank question rows are left out", () => {
    const saved = categoryFormFrom({ ...category, metadata: { ...category.metadata, faqs: [] } });
    expect(categoryPatch(saved, saved)).toBeNull();
    expect(categoryPatch(saved, { ...saved, faqs: [emptyFaq()] })).toBeNull();
    expect(categoryPatch(saved, { ...saved, note: "", description_bn: "ভূমিকা" })).toEqual({
      note: "",
      description_bn: "ভূমিকা",
    });
  });

  it("the heading and the text under the products always travel together", () => {
    const saved = categoryFormFrom(category);
    const form = { ...saved, bottom_text: { en: "New text", bn: "" } };
    expect(categoryPatch(saved, form)).toEqual({
      bottom_heading: { en: "About", bn: "" },
      bottom_text: { en: "New text", bn: "" },
    });
  });

  it("marks a half-written block or question at its own field", () => {
    const saved = categoryFormFrom({});
    const patch = categoryPatch(saved, {
      ...saved,
      bottom_heading: { en: "About", bn: "" },
      faqs: [emptyFaq(), { q: { en: "Which one?", bn: "" }, a: { en: "", bn: "" } }],
    });
    const errors = contentErrors("category", patch);
    expect(errors["bottom_text.en"]!.en).toContain("Write both");
    // The blank first row is not sent, so the second row is row 0 of the patch.
    expect(errors["faqs.0.a.en"]!.bn).toContain("দুটোই");
  });
});

describe("filter landing page form (issue 859)", () => {
  it("needs its own text in both languages, as plain text", () => {
    expect(contentErrors("filter_page", { intro: { en: "Dahua cameras.", bn: "ডাহুয়া।" } })).toEqual(
      {},
    );
    const errors = contentErrors("filter_page", { intro: { en: "<b>Dahua</b>", bn: " " } });
    expect(errors["intro.en"]!.en).toContain("Plain text");
    expect(errors["intro.bn"]!.bn).toContain("দুই ভাষাতেই");
    const digits = contentErrors("filter_page", {
      seo_title: { en: "ক্যামেরা ৪", bn: "" },
    });
    expect(digits["seo_title.en"]!.en).toContain("Latin digits");
    expect(digits["seo_title.en"]!.bn).toContain("লাতিন");
  });
});

describe("product page notes form", () => {
  const metadata = {
    pros: ["Sharp at night", 5, "Easy setup"],
    compare_with: ["dome-2mp"],
    summary_bn: "ভালো ক্যামেরা",
    features: ["Night vision"],
  };

  it("shows each list as text, one entry per line", () => {
    expect(productContentFormFrom(metadata)).toEqual({
      pros: "Sharp at night\nEasy setup",
      cons: "",
      best_for: "",
      in_box: "",
      compare_with: "dome-2mp",
      bought_with: "",
      view_360: "",
      summary_bn: "ভালো ক্যামেরা",
      take_note: "",
      take_note_bn: "",
      reviewed_by: "",
      reviewed_at: "",
      spec_pdf: "",
      video_url: "",
      title_bn: "",
      description_bn: "",
      warranty_text: "",
      warranty_text_bn: "",
      content_status: "",
    });
    expect(linesOf(" a \n\n b\n")).toEqual(["a", "b"]);
  });

  it("reads and sends the Bangla text, the warranty terms and the content mark (issue 303)", () => {
    const saved = productContentFormFrom({
      title_bn: "বুলেট ক্যামেরা",
      description_bn: "রাতে পরিষ্কার ছবি।",
      warranty_text: "2 years brand warranty.",
      content_status: "unique",
    });
    expect(saved).toMatchObject({
      title_bn: "বুলেট ক্যামেরা",
      description_bn: "রাতে পরিষ্কার ছবি।",
      warranty_text: "2 years brand warranty.",
      warranty_text_bn: "",
      content_status: "unique",
    });
    // A mark the server would not accept reads as "not marked".
    for (const content_status of ["missing", "Unique", true, null]) {
      expect(productContentFormFrom({ content_status }).content_status).toBe("");
    }
    expect(productContentPatch(saved, saved)).toBeNull();
    expect(
      productContentPatch(saved, { ...saved, title_bn: "", content_status: "distributor_copy" }),
    ).toEqual({ title_bn: "", content_status: "distributor_copy" });
    // The widget refuses what the server refuses.
    expect(
      Object.keys(
        contentErrors("product_content", {
          title_bn: "ক".repeat(CONTENT_LIMITS.product_title + 1),
          description_bn: "<script>alert(1)</script>",
          warranty_text: '<img src=x onerror="alert(1)">',
          content_status: "missing",
        }),
      ).sort(),
    ).toEqual(["content_status", "description_bn", "title_bn", "warranty_text"]);
    // 200 Bangla characters are 400 code units: fine, as the counter says.
    expect(
      contentErrors("product_content", { title_bn: "কি".repeat(CONTENT_LIMITS.product_title) }),
    ).toEqual({});
  });

  it("sends changed keys only, lists as arrays; an emptied list is sent empty", () => {
    const saved = productContentFormFrom({ pros: ["Sharp at night", "Easy setup"] });
    expect(productContentPatch(saved, saved)).toBeNull();
    // A blank line or spaces alone change nothing.
    expect(
      productContentPatch(saved, { ...saved, pros: "Sharp at night\n\n Easy setup " }),
    ).toBeNull();
    expect(
      productContentPatch(saved, { ...saved, pros: "", in_box: "Camera\nScrews", spec_pdf: "x" }),
    ).toEqual({ pros: [], in_box: ["Camera", "Screws"], spec_pdf: "x" });
    // The 360° photos (issue 733): one link per line, sent as a list.
    expect(
      productContentPatch(saved, {
        ...saved,
        view_360: " https://m.test/1.webp \nhttps://m.test/2.webp",
      }),
    ).toEqual({ view_360: ["https://m.test/1.webp", "https://m.test/2.webp"] });
  });

  it("sends the shop note and reviewer fields; marks a future date (issue 1501)", () => {
    const saved = productContentFormFrom({});
    expect(
      productContentPatch(saved, {
        ...saved,
        take_note: "Tested in our showroom.",
        reviewed_by: "Sales team",
        reviewed_at: "2026-12-20",
      }),
    ).toEqual({
      take_note: "Tested in our showroom.",
      reviewed_by: "Sales team",
      reviewed_at: "2026-12-20",
    });
    const errors = contentErrors("product_content", { reviewed_at: "2999-01-01" });
    expect(errors.reviewed_at!.en).toContain("future");
    expect(errors.reviewed_at!.bn).toBeTruthy();
  });

  it("marks what the server would refuse", () => {
    const saved = productContentFormFrom({});
    const patch = productContentPatch(saved, {
      ...saved,
      spec_pdf: "https://cdn.example.com/sheet.html",
      compare_with: "a\nb\nc\nd",
      cons: "<i>Heavy</i>",
    });
    const errors = contentErrors("product_content", patch);
    expect(errors.spec_pdf!.en).toContain(".pdf");
    expect(errors.compare_with!.en).toBe("No more than 3 allowed");
    expect(errors["cons.0"]!.bn).toContain("HTML");
  });

  it("bought together and the video (issue 907)", () => {
    const saved = productContentFormFrom({
      bought_with: ["nvr-8ch"],
      video_url: "https://youtu.be/dQw4w9WgXcQ",
    });
    expect(saved.bought_with).toBe("nvr-8ch");
    expect(saved.video_url).toBe("https://youtu.be/dQw4w9WgXcQ");
    expect(
      productContentPatch(saved, { ...saved, bought_with: "nvr-8ch\ncat6", video_url: "" }),
    ).toEqual({
      bought_with: ["nvr-8ch", "cat6"],
      video_url: "",
    });
    const errors = contentErrors(
      "product_content",
      productContentPatch(saved, {
        ...saved,
        bought_with: "a\nb\nc\nd",
        video_url: "https://vimeo.com/1",
      }),
    );
    expect(errors.bought_with!.en).toBe("No more than 3 allowed");
    expect(errors.video_url!.en).toContain("YouTube");
  });
});

describe("product details form (issue 297)", () => {
  const metadata = {
    model_number: "DS-2CD1043G0-I",
    warranty: 24,
    features: ["Night vision", 5, "IP67"],
    key_specs: { Resolution: "4MP", Channels: 8, Nested: { a: 1 } },
    needs_photo: true,
    pros: ["Sharp at night"],
  };

  it("shows the saved facts as text: one feature per line, one “Name: value” per line", () => {
    expect(productDetailsFormFrom(metadata)).toEqual({
      model_number: "DS-2CD1043G0-I",
      mpn: "",
      warranty: "24",
      features: "Night vision\nIP67",
      key_specs: "Resolution: 4MP\nChannels: 8",
      needs_photo: true,
      featured: false,
    });
    expect(productDetailsFormFrom(null)).toEqual({
      model_number: "",
      mpn: "",
      warranty: "",
      features: "",
      key_specs: "",
      needs_photo: false,
      featured: false,
    });
    // The value keeps its own colons ("Ratio: 16:9"); a line without a colon has no value.
    expect(specsOf(" Ratio : 16:9 \n\nPoE")).toEqual({ Ratio: "16:9", PoE: "" });
  });

  it("sends only what changed, typed as the server expects", () => {
    const saved = productDetailsFormFrom(metadata);
    expect(productDetailsPatch(saved, saved)).toBeNull();
    expect(productDetailsPatch(saved, { ...saved, model_number: " DS-2CD1043G0-I " })).toBeNull();
    expect(
      productDetailsPatch(saved, {
        ...saved,
        warranty: " 36 ",
        features: "",
        key_specs: "Resolution: 4MP\nChannels: 16",
        needs_photo: false,
      }),
    ).toEqual({
      warranty: 36,
      features: [],
      key_specs: { Resolution: "4MP", Channels: "16" },
      needs_photo: false,
    });
    expect(productDetailsPatch(saved, { ...saved, warranty: "", key_specs: "" })).toEqual({
      warranty: "",
      key_specs: {},
    });
    // The home page's Featured switch (issue 1118): sent only when it is flipped.
    expect(productDetailsPatch(saved, { ...saved, featured: true })).toEqual({ featured: true });
    const on = productDetailsFormFrom({ ...metadata, featured: true });
    expect(on.featured).toBe(true);
    expect(productDetailsPatch(on, { ...on, featured: false })).toEqual({ featured: false });
  });

  it("marks what the server would refuse", () => {
    const saved = productDetailsFormFrom({});
    const errors = contentErrors(
      "product_details",
      productDetailsPatch(saved, {
        ...saved,
        warranty: "2 years",
        key_specs: "PoE\nBad<b>: 1",
        features: "<i>Heavy</i>",
      }),
    );
    expect(errors.warranty).toBeTruthy();
    expect(errors["key_specs.PoE"]!.en).toBe("This field is required");
    expect(errors["key_specs.Bad<b>"]!.bn).toContain("কোলনের আগে");
    expect(errors["features.0"]!.bn).toContain("HTML");
    expect(
      contentErrors("product_details", {
        key_specs: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`S${i}`, "1"])),
      }).key_specs!.en,
    ).toBe("No more than 30 specs allowed");
  });
});

describe("brand page text form (#164)", () => {
  const saved = brandFormFrom({
    description: { en: "Cameras.", bn: "" },
    content: {
      seo_title: "Dahua",
      faqs: [
        { q: { en: "Q?", bn: "" }, a: { en: "A.", bn: "" } },
        { q: {}, a: null },
      ],
    },
  });

  it("reads the intro, the content keys and skips unreadable FAQ rows", () => {
    expect(saved.description).toEqual({ en: "Cameras.", bn: "" });
    expect(saved.seo_title).toBe("Dahua");
    expect(saved.faqs).toHaveLength(1);
    expect(saved.bottom_heading).toEqual({ en: "", bn: "" });
    expect(brandFormFrom({}).description).toEqual({ en: "", bn: "" });
  });

  it("sends changed keys only; blank FAQ rows stay out; the block travels as a pair", () => {
    expect(brandPatch(saved, saved)).toBeNull();
    expect(brandPatch(saved, { ...saved, faqs: [...saved.faqs, emptyFaq()] })).toBeNull();
    const heading = { en: "Why Dahua", bn: "" };
    expect(brandPatch(saved, { ...saved, bottom_heading: heading })).toEqual({
      bottom_heading: heading,
      bottom_text: { en: "", bn: "" },
    });
  });

  it("checks the patch with the server's brand schema", () => {
    expect(contentErrors("brand", { seo_title: "<b>x</b>" })).toHaveProperty("seo_title");
    expect(contentErrors("brand", { seo_title: "Dahua cameras" })).toEqual({});
  });
});

describe("brand hub extras form (#165)", () => {
  const chip = { label: { en: "WizSense", bn: "" }, href: "/search?q=wizsense" };
  const saved = brandFormFrom({
    content: { official_partner: true, series: [chip, { label: null }], best_sellers: ["a", "b"] },
  });

  it("reads the ticks (only true is ticked), the chips and the pick", () => {
    expect(saved.official_partner).toBe(true);
    expect(saved.genuine).toBe(false);
    expect(brandFormFrom({ content: { genuine: "yes" } }).genuine).toBe(false);
    expect(saved.series).toEqual([chip]);
    expect(saved.best_sellers).toBe("a\nb");
  });

  it("sends changed keys; blank chip rows stay out; the pick as a list of handles", () => {
    expect(brandPatch(saved, saved)).toBeNull();
    expect(brandPatch(saved, { ...saved, series: [...saved.series, emptySeries()] })).toBeNull();
    expect(brandPatch(saved, { ...saved, genuine: true })).toEqual({ genuine: true });
    expect(brandPatch(saved, { ...saved, best_sellers: " a \n\n c " })).toEqual({
      best_sellers: ["a", "c"],
    });
    expect(brandPatch(saved, { ...saved, series: [] })).toEqual({ series: [] });
  });

  it("staff wording for a bad link or a missing English label", () => {
    const errors = contentErrors("brand", {
      series: [
        { label: { en: "X", bn: "" }, href: "https://elsewhere.example" },
        { label: { en: "", bn: "লাইট" }, href: "/search?q=lite" },
      ],
    });
    expect(errors["series.0.href"]?.en).toMatch(/page of this shop/);
    expect(errors["series.1.label.en"]?.en).toMatch(/English label/);
  });
});

// Issue 304: the product SEO widget's new fields and its search result preview.
describe("product SEO: canonical, GTIN, MPN, Merchant Center, SERP preview", () => {
  it("staff wording for each refusal, in both languages", () => {
    const errors = contentErrors("product_seo", {
      canonical_url: "dahua",
      gtin: "4006381333932",
      mpn: "<b>x</b>",
    });
    expect(errors.canonical_url?.en).toContain("page of this shop");
    expect(errors.gtin?.en).toContain("Not a valid GTIN");
    expect(errors.gtin?.bn).toContain("GTIN");
    expect(errors.mpn?.en).toBeTruthy();
    expect(
      contentErrors("product_seo", {
        canonical_url: "/dahua-ipc",
        gtin: "4006381333931",
        mpn: "DH-IPC-1",
        merchant_feed: false,
      }),
    ).toEqual({});
  });

  it("the preview cuts at a word, about where Google does; short text is unchanged", () => {
    expect(serpCut("Dahua 2MP camera", 60)).toBe("Dahua 2MP camera");
    const long = "word ".repeat(40).trim();
    const cut = serpCut(long, 155);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(155);
    expect(cut).not.toContain("wor…");
    // Runs of whitespace count once, as the save keeps them.
    expect(serpCut("  Dahua \n 2MP  ", 60)).toBe("Dahua 2MP");
    // No space near the end: cut at the limit, with the ellipsis inside it.
    expect(serpCut("x".repeat(80), 60)).toBe(`${"x".repeat(59)}…`);
  });

  it("the preview never cuts inside a character: emoji, ZWJ sequences, Bangla conjuncts", () => {
    const family = "👨‍👩‍👧";
    expect(serpCut(family.repeat(60), 60)).toBe(family.repeat(60));
    expect(serpCut(family.repeat(61), 60)).toBe(`${family.repeat(59)}…`);
    expect(serpCut("📷".repeat(70), 60)).toBe(`${"📷".repeat(59)}…`);
    expect(serpCut("e\u0301".repeat(70), 60)).toBe(`${"e\u0301".repeat(59)}…`);
    // Sixty Bangla characters fit although they are 240 code units.
    expect(serpCut("ক্যা".repeat(60), 60)).toBe("ক্যা".repeat(60));
    expect(serpCut("স্ত্রী".repeat(61), 60)).toBe(`${"স্ত্রী".repeat(59)}…`);
    // Bangla words: the cut falls on a word space.
    const words = "নিরাপত্তা ক্যামেরা ".repeat(12).trim();
    const cut = serpCut(words, 60);
    expect(cut.endsWith("…")).toBe(true);
    expect(words.startsWith(cut.slice(0, -1))).toBe(true);
    expect(words[cut.length - 1]).toBe(" ");
    expect(["নিরাপত্তা", "ক্যামেরা"]).toContain(cut.slice(0, -1).split(" ").pop());
  });

  it("one colour rule: fine to the recommended length, a warning above, an error above the limit", () => {
    const title = SEO_LENGTHS.title;
    expect(title).toEqual({ shown: 60, max: CONTENT_LIMITS.seo_title });
    expect(SEO_LENGTHS.description).toEqual({ shown: 155, max: CONTENT_LIMITS.seo_description });
    const tone = (n: number, limits: { shown?: number; max?: number }) =>
      lengthCheck("x".repeat(n), limits).tone;
    expect(tone(0, title)).toBe("ok");
    expect(tone(60, title)).toBe("ok");
    expect(tone(61, title)).toBe("warn");
    expect(tone(title.max, title)).toBe("warn");
    expect(tone(title.max + 1, title)).toBe("error");
    // A field with a hard limit only, and one with none.
    expect(tone(120, { max: 120 })).toBe("ok");
    expect(tone(121, { max: 120 })).toBe("error");
    expect(tone(9999, {})).toBe("ok");
  });

  it("the counter is an error whenever the save says too long, at the stored-size ceiling too (issue 1648)", () => {
    const title = SEO_LENGTHS.title;
    // 120 characters by count, more stored than 120 characters may need.
    const conjuncts = "ন্ত্র".repeat(120);
    expect(contentErrors("product_seo", { seo_title_bn: conjuncts }).seo_title_bn!.en).toContain(
      "Too long",
    );
    expect(lengthCheck(conjuncts, title)).toEqual({ count: 120, tone: "error", over: "stored" });
    // 20 family emoji and 30 letters at a limit of 60: 50 characters, refused all the same.
    const families = "👨‍👩‍👧‍👦".repeat(20) + "x".repeat(30);
    expect(lengthCheck(families, { max: 60 })).toEqual({
      count: 50,
      tone: "error",
      over: "stored",
    });
    // What the counter adds beside the number, in both languages.
    expect(lengthNote(lengthCheck(conjuncts, title), title)!.en).toBe(
      "too much to save: shorten it",
    );
    expect(lengthNote(lengthCheck("x".repeat(121), title), title)).toEqual({
      en: "limit 120",
      bn: "সীমা 120",
    });
    // Nothing to add when the counter already shows the limit, or when the text is fine.
    expect(lengthNote(lengthCheck("x".repeat(121), { max: 120 }), { max: 120 })).toBeUndefined();
    expect(lengthNote(lengthCheck("x".repeat(61), title), title)).toBeUndefined();
    for (const text of [conjuncts, "x".repeat(121), "ক্যা".repeat(120), "x".repeat(61)]) {
      const refused = "seo_title" in contentErrors("product_seo", { seo_title: text });
      expect(lengthCheck(text, title).tone === "error").toBe(refused);
    }
  });

  it("the save check counts as the counter does, and says so in staff words", () => {
    const max = CONTENT_LIMITS.seo_title;
    expect(contentErrors("product_seo", { seo_title_bn: "ক্যা".repeat(max) })).toEqual({});
    expect(contentErrors("product_seo", { seo_title_bn: "ক্যা".repeat(max + 1) })).toEqual({
      seo_title_bn: {
        en: `Too long: use up to ${max} characters`,
        bn: `বেশি লম্বা: সর্বোচ্চ ${max} অক্ষর লিখুন`,
      },
    });
  });

  it("the preview's link line: the shop's address and the path, as a search result shows them", () => {
    expect(serpUrl("https://shop.example", "/dahua-ipc")).toBe("shop.example › dahua-ipc");
    expect(serpUrl("https://www.shop.example/", "/bn/dahua-ipc")).toBe(
      "www.shop.example › bn › dahua-ipc",
    );
    expect(serpUrl("http://localhost:3000", "/dahua-ipc")).toBe("localhost:3000 › dahua-ipc");
    // No address on this installation (or not a real one): the path alone.
    expect(serpUrl(null, "/dahua-ipc")).toBe("/dahua-ipc");
    expect(serpUrl(undefined, "/bn/dahua-ipc")).toBe("/bn/dahua-ipc");
    expect(serpUrl("", "/dahua-ipc")).toBe("/dahua-ipc");
    expect(serpUrl("not an address", "/dahua-ipc")).toBe("/dahua-ipc");
  });
});
