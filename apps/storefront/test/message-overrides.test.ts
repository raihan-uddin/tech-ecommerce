// Issue 1069: per-client message overrides (clients/<id>/messages/<locale>.json). The shared
// catalogues stay the single source of keys; an override may only reword an existing message.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listClients } from "@technova/clients";
import { afterAll, describe, expect, it } from "vitest";
import { flatten, overrideProblems } from "../src/i18n/message-checks.ts";
import { mergeMessages, withOverrides } from "../src/i18n/message-overrides.ts";
import { loadMessageOverrides } from "../src/lib/site-load.ts";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

// Fixture catalogue and overrides: no real client content here.
const shared = {
  en: {
    home: { title: "Welcome", greeting: "Hello {name}" },
    cart: { count: "{count, plural, one {{n} item} other {{n} items}}" },
    terms: "I agree to the <terms>terms</terms>",
  },
  bn: {
    home: { title: "স্বাগতম", greeting: "হ্যালো {name}" },
    cart: { count: "{count, plural, other {{n}টি পণ্য}}" },
    terms: "আমি <terms>শর্তাবলী</terms> মানি",
  },
};

describe("overrideProblems (issue 1069)", () => {
  it("accepts a sparse override that keeps keys, placeholders and tags", () => {
    const overrides = {
      en: {
        home: { greeting: "Hi {name}, {name}!" },
        cart: { count: "{count, plural, one {{n} camera} other {{n} cameras}}" },
        terms: "Accept the <terms>shop terms</terms>",
      },
      bn: {
        home: { greeting: "শুভেচ্ছা {name}" },
        cart: { count: "{count, plural, other {{n}টি ক্যামেরা}}" },
        terms: "<terms>শর্তাবলী</terms> মানছি",
      },
    };
    expect(overrideProblems(overrides, shared)).toEqual([]);
    expect(overrideProblems({}, shared)).toEqual([]);
  });

  it("fails on a key the shared catalogue does not have", () => {
    const overrides = {
      en: { home: { tagline: "New" }, cart: "Cart", terms: { short: "Terms" } },
      bn: { home: { tagline: "নতুন" }, cart: "কার্ট", terms: { short: "শর্ত" } },
    };
    expect(overrideProblems(overrides, shared)).toEqual([
      "bn: cart: not a message key of the shared catalogue",
      "bn: home.tagline: not a message key of the shared catalogue",
      "bn: terms.short: not a message key of the shared catalogue",
      "en: cart: not a message key of the shared catalogue",
      "en: home.tagline: not a message key of the shared catalogue",
      "en: terms.short: not a message key of the shared catalogue",
    ]);
  });

  it("fails when a placeholder, plural argument or tag is dropped, renamed or added", () => {
    const overrides = {
      en: {
        home: { greeting: "Hello {customer}" },
        cart: { count: "{n} items" },
        terms: "I agree to the <link>terms</link>",
      },
      bn: {
        home: { greeting: "হ্যালো" },
        cart: { count: "{count, plural, other {{n}টি পণ্য}} {extra}" },
        terms: "আমি শর্তাবলী মানি",
      },
    };
    expect(overrideProblems(overrides, shared)).toEqual([
      "bn: cart.count: placeholders are count, extra, n, the shared message has count, n",
      "bn: home.greeting: placeholders are (none), the shared message has name",
      "bn: terms: tags are (none), the shared message has terms",
      "en: cart.count: placeholders are n, the shared message has count, n",
      "en: home.greeting: placeholders are customer, the shared message has name",
      "en: terms: tags are link, the shared message has terms",
    ]);
  });

  it("fails when a key is overridden in one locale only", () => {
    expect(overrideProblems({ en: { home: { title: "Shop" } } }, shared)).toEqual([
      "bn: home.title: overridden in en but not in bn",
    ]);
    expect(overrideProblems({ en: {}, bn: { home: { title: "দোকান" } } }, shared)).toEqual([
      "en: home.title: overridden in bn but not in en",
    ]);
  });

  it("fails on empty values, non-string values and unknown locales", () => {
    expect(
      overrideProblems(
        { en: { home: { title: " " }, terms: 5 }, bn: { home: { title: "দোকান" } }, hi: {} },
        shared,
      ),
    ).toEqual([
      "en: home.title: empty",
      "en: terms: must be a string or an object of strings",
      "hi: no shared catalogue for this locale",
    ]);
  });

  it("keeps the Bangla rules of the shared catalogue: Latin digits and latn formats", () => {
    const withBn = (count: string) =>
      overrideProblems(
        { en: { cart: { count: shared.en.cart.count } }, bn: { cart: { count } } },
        shared,
      );
    expect(withBn("{count, plural, other {{n}টি, ২৪ ঘণ্টা}}")).toEqual([
      "bn: cart.count: use Latin digits",
    ]);
    expect(withBn("{count, plural, other {#টি {n}}}")).toEqual([
      "bn: cart.count: use {count, number, latn} instead of #",
    ]);
    expect(withBn("{count, number} {n}")).toEqual(["bn: cart.count: add the latn format"]);
    expect(withBn("{count, number, latn} {n}")).toEqual([]);
  });
});

describe("mergeMessages (issue 1069)", () => {
  it("replaces only the overridden leaves and leaves the shared tree untouched", () => {
    const before = JSON.stringify(shared.en);
    const merged = mergeMessages(shared.en, { home: { title: "Shop" } });
    expect(merged).toEqual({ ...shared.en, home: { title: "Shop", greeting: "Hello {name}" } });
    expect(merged.cart).toBe(shared.en.cart);
    expect(JSON.stringify(shared.en)).toBe(before);
  });

  it("returns the shared catalogue itself when there is no override", () => {
    expect(mergeMessages(shared.en, undefined)).toBe(shared.en);
  });
});

describe("client override files (issue 1069)", () => {
  const dir = mkdtempSync(join(tmpdir(), "message-overrides-"));
  afterAll(() => rmSync(dir, { recursive: true }));
  const write = (id: string, locale: string, tree: unknown) => {
    mkdirSync(join(dir, id, "messages"), { recursive: true });
    writeFileSync(join(dir, id, "messages", `${locale}.json`), JSON.stringify(tree));
  };
  // Any real message without placeholders, as a nested override tree.
  const [key] = [...flatten(en)].find(([, value]) => !/[{<]/.test(value))!;
  const nest = (value: string) =>
    key.split(".").reduceRight<unknown>((tree, part) => ({ [part]: tree }), value);

  it("a client without a messages folder has no overrides", () => {
    expect(loadMessageOverrides("none", dir)).toEqual({});
  });

  it("loads valid files; merged over the shared catalogue only that key changes", () => {
    write("ok", "en", nest("Reworded"));
    write("ok", "bn", nest("নতুন লেখা"));
    const overrides = loadMessageOverrides("ok", dir) as Record<string, Record<string, unknown>>;
    for (const [locale, base, value] of [
      ["en", en, "Reworded"],
      ["bn", bn, "নতুন লেখা"],
    ] as const) {
      const merged = flatten(mergeMessages(base, overrides[locale]));
      expect(merged.get(key)).toBe(value);
      expect(new Map([...merged].filter(([k]) => k !== key))).toEqual(
        new Map([...flatten(base)].filter(([k]) => k !== key)),
      );
    }
  });

  it("an invalid file fails the load (and so the build) with every problem listed", () => {
    write("bad", "en", { noSuchNamespace: { key: "x" } });
    expect(() => loadMessageOverrides("bad", dir)).toThrow(
      "Invalid clients/bad/messages:\n" +
        "bn: noSuchNamespace.key: overridden in en but not in bn\n" +
        "en: noSuchNamespace.key: not a message key of the shared catalogue",
    );
  });

  it("every client's override files are valid", () => {
    for (const id of listClients()) expect(() => loadMessageOverrides(id), id).not.toThrow();
  });

  it("the catalogue in use is the shared one when the active client has no overrides", () => {
    if (process.env.TN_MESSAGES === "{}") expect(withOverrides("en", en)).toBe(en);
  });
});
