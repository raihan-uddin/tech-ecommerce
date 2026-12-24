import { plainText, publicName, questionView, reviewView } from "../reviews";

describe("reviews: public name and plain text (issue 903)", () => {
  it("shows the first name and the last initial only", () => {
    expect(publicName("Rahim", "Uddin")).toBe("Rahim U.");
    expect(publicName("  Md Rahim ", " uddin")).toBe("Md U.");
    expect(publicName("রহিম", "উদ্দিন")).toBe("রহিম উ.");
    expect(publicName("Rahim", null)).toBe("Rahim");
    expect(publicName("Rahim", "  ")).toBe("Rahim");
    expect(publicName(null, "Uddin")).toBeNull();
    expect(publicName("", "")).toBeNull();
  });

  it.each([
    "buyer@example.test",
    "01711000100 U.",
    "+880",
    "০১৭১১০০০১০০",
    "cus_01JABCDEFGHJKMNPQRSTVWXYZ0",
  ])("a saved name like %s is not shown with the review or question", (author_name) => {
    const at = new Date(0);
    const base = { id: "x", author_name, created_at: at, updated_at: at };
    const review = { ...base, rating: 5, title: null, text: "Fine", reply: null, replied_at: null };
    const question = { ...base, question: "Is it?", answer: "Yes", answered_at: at };
    expect(reviewView(review).author).toBeNull();
    expect(questionView(question).author).toBeNull();
    expect(reviewView({ ...review, author_name: "Rahim U." }).author).toBe("Rahim U.");
  });

  it("cleans typed text and enforces the length after cleaning", () => {
    const text = plainText(3, 10);
    expect(text.parse("  hello \u0007\u0000 ")).toBe("hello");
    expect(text.parse("a\n\n\n\n\nb")).toBe("a\n\nb");
    expect(text.parse("<b>x</b>")).toBe("<b>x</b>"); // kept as typed: it is printed as text
    expect(text.safeParse(" \u0000a\u0000 ").success).toBe(false); // 1 character left
    expect(text.safeParse("x".repeat(11)).success).toBe(false);
    expect(text.safeParse(42).success).toBe(false);
  });

  it("store views carry the public fields only", () => {
    const at = new Date(0);
    const row = {
      id: "prev_1",
      product_id: "prod_1",
      customer_id: "cus_1",
      author_name: "Rahim U.",
      rating: 4,
      title: null,
      text: "Good camera for the price.",
      status: "approved",
      reply: null,
      replied_at: null,
      created_at: at,
      updated_at: at,
    };
    expect(Object.keys(reviewView(row)).sort()).toEqual(
      [
        "author",
        "created_at",
        "id",
        "rating",
        "reply",
        "text",
        "title",
        "updated_at",
        "verified_purchase",
      ].sort(),
    );
    expect(reviewView({ ...row, reply: "Thanks", replied_at: at }).reply).toEqual({
      text: "Thanks",
      at,
    });
    const question = {
      id: "pques_1",
      product_id: "prod_1",
      customer_id: "cus_1",
      author_name: null,
      question: "Is it waterproof?",
      status: "published",
      answer: "Yes, IP67.",
      answered_at: at,
      created_at: at,
    };
    expect(Object.keys(questionView(question)).sort()).toEqual(
      ["answer", "answered_at", "answered_by", "author", "created_at", "id", "question"].sort(),
    );
    expect(questionView(question).answered_by).toBeNull(); // the shop answered
    // Issue 327: the name shown with the answer is all that leaves; no staff identifier does.
    const signed = {
      ...question,
      answered_by: "Tania Rahman",
      answered_by_id: "user_01STAFF",
      actor_user_id: "user_01STAFF",
      staff_email: "staff@example.test",
      user: { id: "user_01STAFF", email: "staff@example.test" },
    };
    expect(questionView(signed).answered_by).toBe("Tania Rahman");
    expect(JSON.stringify(questionView(signed))).not.toMatch(/user_|@/);
  });
});
