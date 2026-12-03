import { parseLang, readLang, storageKey, subscribeLang, writeLang } from "../i18n";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("admin language (one at a time)", () => {
  const g = globalThis as { localStorage?: unknown };
  afterEach(() => {
    delete g.localStorage;
  });

  it("is English unless বাংলা was saved", () => {
    expect(parseLang(null)).toBe("en");
    expect(parseLang("fr")).toBe("en");
    expect(parseLang("bn")).toBe("bn");
  });

  it("remembers the choice per staff user", () => {
    const storage = fakeStorage({ [storageKey("user_a")]: "bn" });
    g.localStorage = storage;
    expect(readLang("user_a")).toBe("bn");
    expect(readLang("user_b")).toBe("en");

    writeLang("user_b", "bn");
    expect(storage.data[storageKey("user_b")]).toBe("bn");
    expect(readLang("user_b")).toBe("bn");
    expect(readLang("user_a")).toBe("bn");
  });

  it("tells every open screen when the language changes", () => {
    g.localStorage = fakeStorage();
    const seen: string[] = [];
    const stop = subscribeLang(() => seen.push(readLang("user_c")));
    writeLang("user_c", "bn");
    writeLang("user_c", "en");
    stop();
    writeLang("user_c", "bn");
    expect(seen).toEqual(["bn", "en"]);
  });

  it("falls back to English when storage is blocked", () => {
    g.localStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readLang("user_d")).toBe("en");
    expect(() => writeLang("user_d", "bn")).not.toThrow();
    expect(readLang("user_d")).toBe("bn");
  });
});
