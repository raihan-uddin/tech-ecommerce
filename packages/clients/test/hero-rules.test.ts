import { describe, expect, it } from "vitest";
import {
  dhakaDay,
  EVERYONE,
  heroRuleFits,
  heroSlidePlaces,
  heroVisitor,
  parseHeroSignals,
  selectHeroSlides,
  SIGNALS_KEPT_DAYS,
  usesHeroRules,
  VIEWED_MAX,
  withVisit,
  type HeroVisitor,
} from "../src/hero-rules.ts";
import { effectiveHomeBanners, heroRulesInUse, homeBannersSchema } from "../src/home-banners.ts";

// Dynamic hero rules (issue 139): audience, schedule, stock and A/B, alone and together.

const NOW = Date.parse("2026-12-24T06:00:00Z");
const slide = (category: string, extra: object = {}) => ({
  category,
  tab: { en: category },
  title: { en: `${category} title` },
  cta: { en: "Shop" },
  ...extra,
});
const clientHome = { heroSlides: [slide("from-client")], heroBanners: [], promoBanners: [] };
const NEW: HeroVisitor = { segment: "new", viewedCategories: [], bucket: "a" };
const BACK: HeroVisitor = { segment: "returning", viewedCategories: [], bucket: "a" };
const viewed = (...cats: string[]): HeroVisitor => ({ ...BACK, viewedCategories: cats });
const names = (list: readonly { category: string; bucket?: string }[]) =>
  list.map((s) => s.category + (s.bucket ? `:${s.bucket}` : ""));

describe("a slide's rule", () => {
  it("no rule, or the everyone audience, fits every visitor", () => {
    for (const v of [EVERYONE, NEW, BACK]) {
      expect(heroRuleFits({}, v)).toBe(true);
      expect(heroRuleFits({ audience: { segment: "everyone" } }, v)).toBe(true);
    }
  });

  it("new and returning fit only that segment; a visitor nothing is known about fits neither", () => {
    expect(heroRuleFits({ audience: { segment: "new" } }, NEW)).toBe(true);
    expect(heroRuleFits({ audience: { segment: "new" } }, BACK)).toBe(false);
    expect(heroRuleFits({ audience: { segment: "returning" } }, BACK)).toBe(true);
    expect(heroRuleFits({ audience: { segment: "returning" } }, NEW)).toBe(false);
    expect(heroRuleFits({ audience: { segment: "new" } }, EVERYONE)).toBe(false);
    expect(heroRuleFits({ audience: { segment: "returning" } }, EVERYONE)).toBe(false);
  });

  it("returning with a category needs that category among the viewed ones", () => {
    const rule = { audience: { segment: "returning" as const, category: "nvr" } };
    expect(heroRuleFits(rule, viewed("dvr", "nvr"))).toBe(true);
    expect(heroRuleFits(rule, viewed("dvr"))).toBe(false);
    expect(heroRuleFits(rule, BACK)).toBe(false);
    // A new visitor who viewed it today is not returning yet.
    expect(heroRuleFits(rule, { ...NEW, viewedCategories: ["nvr"] })).toBe(false);
  });

  it("an A/B version fits its half only", () => {
    expect(heroRuleFits({ bucket: "a" }, EVERYONE)).toBe(true);
    expect(heroRuleFits({ bucket: "b" }, EVERYONE)).toBe(false);
    expect(heroRuleFits({ bucket: "b" }, { ...NEW, bucket: "b" })).toBe(true);
    expect(heroRuleFits({ bucket: "a" }, { ...NEW, bucket: "b" })).toBe(false);
  });
});

describe("selectHeroSlides", () => {
  const pool = [
    { category: "for-new", audience: { segment: "new" as const } },
    { category: "one" },
    { category: "nvr-fans", audience: { segment: "returning" as const, category: "nvr" } },
    { category: "two" },
    { category: "three" },
    { category: "four" },
    { category: "five" },
  ];

  it("keeps the saved order and shows at most four", () => {
    expect(names(selectHeroSlides(pool, EVERYONE))).toEqual(["one", "two", "three", "four"]);
    expect(names(selectHeroSlides(pool, NEW))).toEqual(["for-new", "one", "two", "three"]);
    expect(names(selectHeroSlides(pool, BACK))).toEqual(["one", "two", "three", "four"]);
    expect(names(selectHeroSlides(pool, viewed("nvr")))).toEqual([
      "one",
      "nvr-fans",
      "two",
      "three",
    ]);
  });

  it("is the same list for the same visitor every time", () => {
    expect(selectHeroSlides(pool, viewed("nvr"))).toEqual(selectHeroSlides(pool, viewed("nvr")));
  });

  it("falls back to the everyone list when no rule fits, and is empty only without one", () => {
    const halves = [{ category: "a-only", bucket: "a" as const }];
    expect(names(selectHeroSlides(halves, { ...NEW, bucket: "b" }))).toEqual(["a-only:a"]);
    expect(selectHeroSlides([{ audience: { segment: "new" as const } }], BACK)).toEqual([]);
  });

  it("usesHeroRules: only an audience other than everyone, or an A/B version", () => {
    expect(usesHeroRules([{}, { audience: { segment: "everyone" } }])).toBe(false);
    expect(usesHeroRules([{}, { audience: { segment: "new" } }])).toBe(true);
    expect(usesHeroRules([{ bucket: "a" }])).toBe(true);
  });
});

describe("heroSlidePlaces", () => {
  it("a slide can be first until a slide for everyone stands before it", () => {
    const places = heroSlidePlaces([
      { audience: { segment: "new" } },
      { audience: { segment: "returning", category: "nvr" } },
      {},
      { audience: { segment: "new" } },
      {},
    ]);
    expect(places).toEqual([
      { first: true, later: false },
      { first: true, later: true },
      { first: true, later: true },
      { first: false, later: true },
      { first: false, later: true },
    ]);
  });

  it("the two versions of the first slide are both first, never after each other", () => {
    expect(heroSlidePlaces([{ bucket: "a" }, { bucket: "b" }, {}])).toEqual([
      { first: true, later: false },
      { first: true, later: false },
      { first: false, later: true },
    ]);
  });
});

describe("the home_banners setting with rules", () => {
  it("heroRulesInUse: an audience or an alternative, in a valid setting", () => {
    expect(heroRulesInUse(null)).toBe(false);
    expect(heroRulesInUse({ heroSlides: [slide("one")] })).toBe(false);
    expect(heroRulesInUse({ heroSlides: [slide("one", { audience: { segment: "new" } })] })).toBe(
      true,
    );
    expect(
      heroRulesInUse({ heroSlides: [slide("one", { alternative: { link: "/deals" } })] }),
    ).toBe(true);
    expect(heroRulesInUse({ heroSlides: "broken" })).toBe(false);
  });

  it("old saved settings still validate, and get no candidates", () => {
    const setting = { heroSlides: [slide("one"), slide("two", { product: "cam-1" })] };
    expect(homeBannersSchema.safeParse(setting).success).toBe(true);
    const out = effectiveHomeBanners(setting, clientHome, NOW);
    expect(names(out.heroSlides as never)).toEqual(["one", "two"]);
    expect(out.heroCandidates).toEqual([]);
    // client.json slides: no candidates either.
    expect(effectiveHomeBanners(null, clientHome, NOW).heroCandidates).toEqual([]);
  });

  it("accepts an audience, and a viewed category only for returning visitors", () => {
    const parse = (audience: object) =>
      homeBannersSchema.safeParse({ heroSlides: [slide("one", { audience })] });
    expect(parse({ segment: "everyone" }).success).toBe(true);
    expect(parse({ segment: "new" }).success).toBe(true);
    expect(parse({ segment: "returning", category: "nvr" }).success).toBe(true);
    expect(parse({ segment: "new", category: "nvr" }).success).toBe(false);
    expect(parse({ segment: "returning", category: "Not A Handle" }).success).toBe(false);
    expect(parse({ segment: "vip" }).success).toBe(false);
  });

  it("accepts an alternative on the first slide only, and never an empty one", () => {
    const alternative = { title: { en: "Another title" } };
    expect(
      homeBannersSchema.safeParse({ heroSlides: [slide("one", { alternative }), slide("two")] })
        .success,
    ).toBe(true);
    expect(
      homeBannersSchema.safeParse({ heroSlides: [slide("one"), slide("two", { alternative })] })
        .success,
    ).toBe(false);
    expect(
      homeBannersSchema.safeParse({ heroSlides: [slide("one", { alternative: {} })] }).success,
    ).toBe(false);
  });

  it("an alternative fills the slide's box: a photo only with the slide's, phone photos with it", () => {
    const img = (n: string) => `/brand/banners/${n}.webp`;
    const parse = (extra: object, alternative: object) =>
      homeBannersSchema.safeParse({ heroSlides: [slide("one", { ...extra, alternative })] });
    expect(parse({}, { image: img("b") }).success).toBe(false);
    expect(parse({ image: img("a") }, { image: img("b") }).success).toBe(true);
    const art = { artwork: true, image: img("a"), imageMobile: img("a-m") };
    expect(parse(art, { image: img("b") }).success).toBe(false);
    expect(parse(art, { image: img("b"), imageMobile: img("b-m") }).success).toBe(true);
    // A Bangla photo of the alternative needs its Bangla phone photo, as on the slide.
    expect(
      parse(art, { image: img("b"), imageMobile: img("b-m"), imageBn: img("b-bn") }).success,
    ).toBe(false);
  });

  it("gives product its own message, not the category one", () => {
    const bad = homeBannersSchema.safeParse({ heroSlides: [slide("one", { product: "Cam 1" })] });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).toContain("a product handle");
    expect(JSON.stringify(bad.error?.issues)).not.toContain("a category handle");
  });

  // Audience, schedule, stock and A/B together (acceptance box 1).
  const setting = {
    heroSlides: [
      slide("first", {
        alternative: { title: { en: "First, said differently" }, link: "/deals" },
      }),
      slide("off", { enabled: false, audience: { segment: "new" } }),
      slide("for-new", { audience: { segment: "new" } }),
      slide("later", {
        startsAt: "2026-12-25T00:00:00+06:00",
        audience: { segment: "returning" },
      }),
      slide("sold-out", { product: "cam-gone", audience: { segment: "returning" } }),
      slide("nvr-fans", { product: "nvr-8", audience: { segment: "returning", category: "nvr" } }),
      slide("two"),
      slide("three"),
    ],
  };
  const inStock = (handle: string) => handle !== "cam-gone";
  const out = effectiveHomeBanners(setting, clientHome, NOW, inStock);

  it("the cached page shows the everyone list: no audience slide, the A version", () => {
    expect(names(out.heroSlides as never)).toEqual(["first:a", "two", "three"]);
    expect((out.heroSlides[0] as { title: { en: string } }).title.en).toBe("first title");
  });

  it("candidates hold only slides that are on, in their dates and in stock", () => {
    expect(names(out.heroCandidates)).toEqual([
      "first:a",
      "first:b",
      "for-new",
      "nvr-fans",
      "two",
      "three",
    ]);
    expect(JSON.stringify(out.heroCandidates)).not.toMatch(/"off"|"later"|"sold-out"/);
    expect(out.heroCandidates.every((s) => !("alternative" in s))).toBe(true);
  });

  it("each visitor gets their list from the candidates", () => {
    const pick = (v: HeroVisitor) => names(selectHeroSlides(out.heroCandidates, v));
    expect(pick(EVERYONE)).toEqual(names(out.heroSlides as never));
    expect(pick(NEW)).toEqual(["first:a", "for-new", "two", "three"]);
    expect(pick({ ...NEW, bucket: "b" })).toEqual(["first:b", "for-new", "two", "three"]);
    expect(pick(BACK)).toEqual(["first:a", "two", "three"]);
    expect(pick({ ...viewed("nvr"), bucket: "b" })).toEqual([
      "first:b",
      "nvr-fans",
      "two",
      "three",
    ]);
    const b = selectHeroSlides(out.heroCandidates, { ...NEW, bucket: "b" })[0]!;
    expect(b.title.en).toBe("First, said differently");
    expect(b.link).toBe("/deals");
    expect(b.cta.en).toBe("Shop");
  });

  it("when the linked product comes back the slide does too, and a start date passes", () => {
    const later = effectiveHomeBanners(setting, clientHome, Date.parse("2026-12-26T00:00:00Z"));
    expect(names(selectHeroSlides(later.heroCandidates, BACK))).toEqual([
      "first:a",
      "later",
      "sold-out",
      "two",
    ]);
  });

  it("with no slide left for everyone the list is empty (the page shows its own slide)", () => {
    const only = { heroSlides: [slide("for-new", { audience: { segment: "new" } })] };
    expect(effectiveHomeBanners(only, clientHome, NOW).heroSlides).toEqual([]);
  });
});

describe("the visitor's signals", () => {
  it("dhakaDay is the date in Asia/Dhaka", () => {
    expect(dhakaDay(Date.parse("2026-12-24T17:59:00Z"))).toBe("2026-12-24");
    expect(dhakaDay(Date.parse("2026-12-24T18:00:00Z"))).toBe("2026-12-25");
  });

  it("a first visit is new; from the next day the visitor is returning", () => {
    const first = withVisit(null, "2026-12-24");
    expect(first).toEqual({ seen: "2026-12-24", last: "2026-12-24", cats: [] });
    expect(heroVisitor(null, "2026-12-24", "a").segment).toBe("new");
    expect(heroVisitor(first, "2026-12-24", "a").segment).toBe("new");
    expect(heroVisitor(first, "2026-12-25", "b")).toEqual({
      segment: "returning",
      viewedCategories: [],
      bucket: "b",
    });
  });

  it("remembers the newest viewed categories, each once, and keeps the first day and the half", () => {
    const stored = {
      seen: "2026-12-01",
      last: "2026-12-02",
      cats: ["nvr", "dvr"],
      ab: "b" as const,
    };
    let s = withVisit(stored, "2026-12-24", ["nvr"]);
    expect(s).toEqual({ seen: "2026-12-01", last: "2026-12-24", cats: ["dvr", "nvr"], ab: "b" });
    for (let i = 0; i < VIEWED_MAX + 3; i++) s = withVisit(s, "2026-12-24", [`cat-${i}`]);
    expect(s.cats).toHaveLength(VIEWED_MAX);
    expect(s.cats.at(-1)).toBe(`cat-${VIEWED_MAX + 2}`);
    expect(withVisit(s, "2026-12-24", ["Not A Handle"]).cats).toEqual(s.cats);
  });

  it("a sub-category view counts for its parent category too", () => {
    const s = withVisit(null, "2026-12-24", ["recorder", "nvr"]);
    expect(s.cats).toEqual(["recorder", "nvr"]);
    const rule = { audience: { segment: "returning" as const, category: "recorder" } };
    expect(heroRuleFits(rule, heroVisitor(s, "2026-12-25", "a"))).toBe(true);
    // Another child of the same parent: the parent is kept once.
    expect(withVisit(s, "2026-12-25", ["recorder", "dvr-xvr"]).cats).toEqual([
      "nvr",
      "recorder",
      "dvr-xvr",
    ]);
  });

  it("reads only its own shape", () => {
    const T = "2026-12-24";
    expect(parseHeroSignals(null, T)).toBeNull();
    expect(parseHeroSignals("not json", T)).toBeNull();
    expect(parseHeroSignals('{"seen":"yesterday"}', T)).toBeNull();
    expect(
      parseHeroSignals('{"seen":"2026-12-01","cats":["nvr",5,"<script>"],"ab":"c","x":1}', T),
    ).toEqual({ seen: "2026-12-01", last: "2026-12-01", cats: ["nvr"] });
    expect(parseHeroSignals('{"seen":"2026-12-01","last":"2026-12-20","ab":"b"}', T)).toEqual({
      seen: "2026-12-01",
      last: "2026-12-20",
      cats: [],
      ab: "b",
    });
  });

  it(`drops the signals ${SIGNALS_KEPT_DAYS} days after the latest visit`, () => {
    const raw = '{"seen":"2026-01-01","last":"2026-09-25","cats":["nvr"],"ab":"b"}';
    // 25 Sep + 90 days = 24 Dec: still kept that day, gone the next.
    expect(parseHeroSignals(raw, "2026-12-24")?.ab).toBe("b");
    expect(parseHeroSignals(raw, "2026-12-25")).toBeNull();
    // A visit moves the date on; a record without `last` counts from its first day.
    const visited = JSON.stringify(withVisit(parseHeroSignals(raw, "2026-12-24"), "2026-12-24"));
    expect(parseHeroSignals(visited, "2027-03-01")?.seen).toBe("2026-01-01");
    expect(parseHeroSignals('{"seen":"2026-01-01"}', "2026-12-24")).toBeNull();
  });
});
