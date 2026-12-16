import { checkedContent, CONTENT_LIMITS } from "../comparisons";

// The written content of an "X vs Y" page (issue 194, F-49): checked on the server before saving.

const side = (over: Record<string, unknown> = {}) => ({
  pros: {
    en: ["One cable for video and power", "  ", "microSD slot"],
    bn: ["এক তারে ভিডিও ও পাওয়ার"],
  },
  cons: { en: ["Costs more"], bn: [] },
  best_for: { en: "  Shops and offices ", bn: "" },
  badge: null,
  ...over,
});
const content = (over: Record<string, unknown> = {}) => ({
  a: side({ badge: "best_value" }),
  b: side({ badge: "best_performance" }),
  our_verdict: { en: "For most shops the IP camera is the better long-term buy.", bn: "" },
  author_role: { en: "Senior CCTV technician", bn: "সিনিয়র সিসিটিভি টেকনিশিয়ান" },
  author_bio: { en: "Installs cameras every week.", bn: "" },
  ...over,
});

describe("checkedContent", () => {
  it("trims, drops empty lines and keeps both languages", () => {
    const c = checkedContent(content())!;
    expect(c.a.pros.en).toEqual(["One cable for video and power", "microSD slot"]);
    expect(c.a.pros.bn).toEqual(["এক তারে ভিডিও ও পাওয়ার"]);
    expect(c.a.best_for).toEqual({ en: "Shops and offices", bn: "" });
    expect(c.a.badge).toBe("best_value");
    expect(c.b.badge).toBe("best_performance");
    expect(c.author_role.bn).toBe("সিনিয়র সিসিটিভি টেকনিশিয়ান");
  });

  it("null clears it; missing parts become empty", () => {
    expect(checkedContent(null)).toBeNull();
    const c = checkedContent({})!;
    expect(c.a).toEqual({
      pros: { en: [], bn: [] },
      cons: { en: [], bn: [] },
      best_for: { en: "", bn: "" },
      badge: null,
    });
    expect(c.our_verdict).toEqual({ en: "", bn: "" });
  });

  it("keeps < and > (shown as text); refuses long text, too many lines, unknown or doubled badges", () => {
    expect(
      checkedContent(content({ our_verdict: { en: "4MP > 2MP", bn: "" } }))!.our_verdict.en,
    ).toBe("4MP > 2MP");
    expect(() =>
      checkedContent(
        content({ our_verdict: { en: "x".repeat(CONTENT_LIMITS.ourVerdict + 1), bn: "" } }),
      ),
    ).toThrow(/longer than/);
    expect(() =>
      checkedContent(
        content({ a: side({ pros: { en: Array(CONTENT_LIMITS.items + 1).fill("x"), bn: [] } }) }),
      ),
    ).toThrow(/at most/);
    expect(() => checkedContent(content({ a: side({ badge: "cheapest" }) }))).toThrow(
      /unknown badge/,
    );
    expect(() =>
      checkedContent(
        content({ a: side({ badge: "best_value" }), b: side({ badge: "best_value" }) }),
      ),
    ).toThrow(/one product only/);
  });
});
