import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { axeViolations, newCustomer, signIn } from "./helpers.ts";

// Product reviews and questions (issue 903) on the mock Store API (E2E_MOCK=1). The mock follows
// the backend: only approved reviews and answered questions are listed, writing needs a session,
// a review also needs a delivered order. Staff steps (approve, answer) and the delivery are mock
// hooks; like the backend, the test then revalidates the product's page.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

// Products only this file writes to. The write flows use one product per project (desktop and
// mobile run side by side), so each sees only its own rows.
const NONE = "prod_21";
const SEEDED = "prod_23";
const FAQ = "prod_28";
const HIDDEN_NAMES = "prod_22";
const flowProduct = (info: TestInfo, desktop: string, mobile: string) =>
  info.project.name === "mobile" ? mobile : desktop;

async function handleOf(request: APIRequestContext, id: string) {
  const res = await request.get(`${MOCK}/store/products?id=${id}`);
  return ((await res.json()) as { products: { handle: string }[] }).products[0]!.handle;
}

/** What the backend does after staff moderate: the product's page is rebuilt. */
async function revalidate(request: APIRequestContext, handle: string) {
  const body = JSON.stringify({ tags: [`product:${handle}`] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await request.post("/api/revalidate", {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature":
        "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

const hook = (request: APIRequestContext, path: string, data: object, token?: string) =>
  request.post(`${MOCK}/__mock/${path}`, {
    data,
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
  });

/** A flow's product has no rows from an earlier run against the same mock. */
async function startClean(request: APIRequestContext, product: string, handle: string) {
  await hook(request, "reviews/reset", { product_id: product });
  await revalidate(request, handle);
}

const RATINGS = [5, 5, 5, 5, 4, 4, 3];
const MARKUP = '<b>Bold</b> claim, see https://spam.example <img src=x onerror="alert(1)">';

async function seed(request: APIRequestContext) {
  const handle = await handleOf(request, SEEDED);
  await hook(request, "reviews/seed", {
    product_id: SEEDED,
    reviews: [
      ...RATINGS.map((rating, i) => ({
        rating,
        author: `Buyer ${i}`,
        text: `Works well, review number ${i}.`,
      })),
      { rating: 4, author: "Nusrat J.", text: MARKUP, reply: "Thank you for the feedback." },
      {
        rating: 5,
        author: "Tanvir A.",
        title: "Great at night",
        text: "Colour picture at night is excellent.",
      },
    ],
    questions: [
      { question: "Does it work with a Dahua NVR?", answer: "Ask us before mixing brands." },
      { question: "Can it record without an NVR?", answer: "Yes, on a microSD card." },
    ],
  });
  await revalidate(request, handle);
  return handle;
}

async function productLd(page: Page) {
  const blocks = await page.locator('main script[type="application/ld+json"]').allTextContents();
  return blocks
    .map((b) => JSON.parse(b) as Record<string, unknown>)
    .find((b) => b["@type"] === "Product");
}

const openTab = async (page: Page, name: RegExp) => {
  await page.getByRole("tab", { name }).click();
  return page.getByRole("tabpanel").filter({ visible: true });
};

test("a product without reviews or questions shows no rating row, no counts and no rating markup", async ({
  page,
  request,
}) => {
  await page.goto(`/${await handleOf(request, NONE)}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("rating-row")).toHaveCount(0);
  // The tabs carry no number, and the panels say so in words.
  await expect(page.getByRole("tab", { name: "Reviews", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Questions", exact: true })).toBeVisible();
  const reviews = await openTab(page, /^Reviews$/);
  await expect(reviews).toContainText("No reviews yet");
  await expect(reviews.getByTestId("review")).toHaveCount(0);
  const questions = await openTab(page, /^Questions$/);
  await expect(questions).toContainText("No questions yet");
  const ld = await productLd(page);
  expect(ld).not.toHaveProperty("aggregateRating");
  expect(ld).not.toHaveProperty("review");
});

test("approved reviews: rating row, summary, distribution, list with Show more, and JSON-LD", async ({
  page,
  request,
}) => {
  const handle = await seed(request);
  await page.goto(`/${handle}`);

  // 9 reviews: 5 five-star, 3 four-star, 1 three-star → 4.4.
  const row = page.getByTestId("rating-row");
  await expect(row.getByRole("img", { name: "Rated 4.4 out of 5, 9 reviews" })).toBeVisible();
  await expect(row.getByRole("link", { name: "4.4 (9 reviews)" })).toBeVisible();
  await expect(row.getByRole("link", { name: "2 questions" })).toBeVisible();

  // The link opens the Reviews tab.
  await row.getByRole("link", { name: "4.4 (9 reviews)" }).click();
  await expect(page.getByRole("tab", { name: "Reviews (9)" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const panel = page.getByTestId("reviews-panel");
  await expect(panel.getByRole("heading", { name: "Ratings & Reviews" })).toBeVisible();
  await expect(panel).toContainText("9 verified ratings");
  await expect(panel.getByRole("listitem", { name: "5 stars: 5" })).toBeVisible();
  await expect(panel.getByRole("listitem", { name: "4 stars: 3" })).toBeVisible();
  await expect(panel.getByRole("listitem", { name: "1 stars: 0" })).toBeVisible();

  // Newest first, five at a time.
  const items = panel.getByTestId("review");
  await expect(items).toHaveCount(5);
  await expect(items.first()).toContainText("Tanvir A.");
  await expect(items.first()).toContainText("Verified purchase");
  await expect(items.first()).toContainText("Great at night");
  await expect(items.nth(1)).toContainText("Reply from");
  await expect(items.nth(1)).toContainText("Thank you for the feedback.");

  // Customer text is printed as text: no markup from it, and no link.
  await expect(items.nth(1)).toContainText(MARKUP);
  await expect(items.nth(1).locator("b, img, a")).toHaveCount(0);

  await panel.getByRole("button", { name: "Show more reviews" }).click();
  await expect(items).toHaveCount(9);
  await expect(panel.getByRole("button", { name: "Show more reviews" })).toHaveCount(0);

  const ld = (await productLd(page)) as {
    aggregateRating: Record<string, unknown>;
    review: { reviewBody: string; author: { name: string } }[];
  };
  expect(ld.aggregateRating).toMatchObject({ ratingValue: 4.4, reviewCount: 9 });
  expect(ld.review).toHaveLength(5);
  expect(ld.review[0]).toMatchObject({ author: { name: "Tanvir A." } });
  expect(ld.review[1]!.reviewBody).toBe(MARKUP);

  expect(await axeViolations(page)).toEqual([]);
});

test("a reviewer's name that is an email or a phone is shown as Customer / ক্রেতা, nowhere as typed", async ({
  page,
  request,
}) => {
  const handle = await handleOf(request, HIDDEN_NAMES);
  const names = ["buyer@example.test", "+880 1711 000100", "০১৭১১০০০১০০"];
  await hook(request, "reviews/seed", {
    product_id: HIDDEN_NAMES,
    reviews: names.map((author) => ({ rating: 5, author, text: "Works well at the shop." })),
    questions: names.map((author) => ({ author, question: "Does it work?", answer: "Yes." })),
  });
  await revalidate(request, handle);
  for (const [path, tab, customer] of [
    [`/${handle}`, /^Reviews/, "Customer"],
    [`/bn/${handle}`, /^রিভিউ/, "ক্রেতা"],
  ] as const) {
    await page.goto(path);
    const items = (await openTab(page, tab)).getByTestId("review");
    await expect(items).toHaveCount(3);
    for (const item of await items.all())
      await expect(item.getByText(customer, { exact: true })).toBeVisible();
    const ld = (await productLd(page)) as { review: { author: { name: string } }[] };
    expect(ld.review.map((r) => r.author.name)).toEqual([customer, customer, customer]);
    // Not in the page's source either (the data sent with it).
    const html = await (await request.get(path)).text();
    for (const name of names) expect(html).not.toContain(name);
  }
});

test("answered questions: the count link opens the tab, questions show with their answers", async ({
  page,
  request,
}) => {
  const handle = await seed(request);
  await page.goto(`/${handle}`);
  await page.getByTestId("rating-row").getByRole("link", { name: "2 questions" }).click();
  await expect(page.getByRole("tab", { name: "Questions (2)" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const panel = page.getByTestId("questions-panel");
  await expect(panel.getByRole("heading", { name: "Questions (2)" })).toBeVisible();
  const items = panel.getByTestId("question");
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText("Q: Can it record without an NVR?");
  await expect(items.first()).toContainText("A: Yes, on a microSD card.");
  expect(await axeViolations(page)).toEqual([]);
});

test("বাংলা: the row, the tabs and both panels are translated and fit the page", async ({
  page,
  request,
}) => {
  const handle = await seed(request);
  await page.goto(`/bn/${handle}`);
  const row = page.getByTestId("rating-row");
  await expect(row.getByRole("link", { name: "4.4 (9টি রিভিউ)" })).toBeVisible();
  await expect(row.getByRole("link", { name: "2টি প্রশ্ন" })).toBeVisible();
  const reviews = await openTab(page, /রিভিউ \(9\)/);
  await expect(reviews.getByRole("heading", { name: "রেটিং ও রিভিউ" })).toBeVisible();
  await expect(reviews).toContainText("যাচাইকৃত ক্রেতা");
  await expect(reviews.getByRole("link", { name: "রিভিউ লিখুন" })).toBeVisible();
  const questions = await openTab(page, /প্রশ্ন \(2\)/);
  await expect(questions).toContainText("প্রশ্ন: Can it record without an NVR?");
  await expect(questions.getByRole("link", { name: "প্রশ্ন করুন" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("signed out: Write a Review and Ask a Question lead to sign-in and back to the product", async ({
  page,
  request,
}) => {
  const handle = await handleOf(request, NONE);
  await page.goto(`/${handle}`);
  const reviews = await openTab(page, /^Reviews$/);
  await reviews.getByRole("link", { name: "Write a Review" }).click();
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe(`/${handle}`);

  await page.goto(`/${handle}`);
  const questions = await openTab(page, /^Questions$/);
  await questions.getByRole("link", { name: "Ask a Question" }).click();
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe(`/${handle}`);
});

test("a buyer writes a review: refused before delivery, waiting after sending, shown once approved", async ({
  page,
  request,
}, info) => {
  const product = flowProduct(info, "prod_25", "prod_26");
  const handle = await handleOf(request, product);
  await startClean(request, product, handle);
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await signIn(page, phone, `/${handle}`);

  // Not delivered yet: the shop says who can review, and offers no form.
  let panel = await openTab(page, /^Reviews/);
  await panel.getByRole("button", { name: "Write a Review" }).click();
  await expect(panel).toContainText("once an order in this account has been delivered");
  await expect(panel).toContainText(
    "orders with the same email and mobile number are then added to your account",
  );
  await expect(panel.getByTestId("review-form")).toHaveCount(0);

  await hook(request, "reviews/delivered", { product_id: product }, token);
  await page.reload();
  panel = await openTab(page, /^Reviews/);
  await panel.getByRole("button", { name: "Write a Review" }).click();
  const form = panel.getByTestId("review-form");

  // Too short: the field says so and nothing is sent.
  await form.getByRole("radio", { name: "4 stars" }).check({ force: true });
  await form.getByLabel("Your review").fill("Too short");
  await form.getByRole("button", { name: "Send review" }).click();
  await expect(form).toContainText("Write at least 10 characters.");

  await form.getByLabel("Title (optional)").fill("Solid camera");
  await form.getByLabel("Your review").fill("Sharp picture and easy to mount on the wall.");
  await form.getByRole("button", { name: "Send review" }).click();
  await expect(panel.getByRole("status")).toContainText("once we approve it");

  // Waiting: not on the page, even after a rebuild.
  await revalidate(request, handle);
  await page.reload();
  await expect(page.getByTestId("rating-row")).toHaveCount(0);
  panel = await openTab(page, /^Reviews/);
  await expect(panel.getByTestId("review")).toHaveCount(0);
  // The writer can open it again and sees that it waits.
  await panel.getByRole("button", { name: "Write a Review" }).click();
  await expect(panel.getByTestId("review-form")).toContainText("waiting for approval");
  await expect(panel.getByLabel("Your review")).toHaveValue(
    "Sharp picture and easy to mount on the wall.",
  );

  // Staff approve it.
  await hook(request, "reviews/approve", { product_id: product });
  await revalidate(request, handle);
  await page.reload();
  await expect(
    page.getByTestId("rating-row").getByRole("link", { name: "4.0 (1 review)" }),
  ).toBeVisible();
  panel = await openTab(page, /Reviews \(1\)/);
  const item = panel.getByTestId("review");
  await expect(item).toHaveCount(1);
  // First name and last initial only.
  await expect(item).toContainText("Karim A.");
  await expect(item).not.toContainText("Ahmed");
  await expect(item).toContainText("Verified purchase");
  await expect(item).toContainText("Solid camera");
});

test("a customer asks a question: it shows once staff answered it", async ({
  page,
  request,
}, info) => {
  const product = flowProduct(info, "prod_27", "prod_29");
  const handle = await handleOf(request, product);
  await startClean(request, product, handle);
  const phone = newPhone();
  await newCustomer(request, phone);
  await signIn(page, phone, `/${handle}`);

  let panel = await openTab(page, /^Questions/);
  await panel.getByRole("button", { name: "Ask a Question" }).click();
  const form = panel.getByTestId("question-form");
  await form.getByLabel("Your question").fill("Short?");
  await form.getByRole("button", { name: "Send question" }).click();
  await expect(form).toContainText("Write at least 10 characters.");
  await form.getByLabel("Your question").fill("Is the power adapter in the box?");
  await form.getByRole("button", { name: "Send question" }).click();
  await expect(panel.getByRole("status")).toContainText("once we answer it");

  await revalidate(request, handle);
  await page.reload();
  panel = await openTab(page, /^Questions/);
  await expect(panel.getByTestId("question")).toHaveCount(0);

  await hook(request, "questions/answer", { product_id: product, answer: "Yes, a 12V adapter." });
  await revalidate(request, handle);
  await page.reload();
  await expect(
    page.getByTestId("rating-row").getByRole("link", { name: "1 question" }),
  ).toBeVisible();
  panel = await openTab(page, /Questions \(1\)/);
  await expect(panel.getByTestId("question")).toContainText("Q: Is the power adapter in the box?");
  await expect(panel.getByTestId("question")).toContainText("A: Yes, a 12V adapter.");
});

// Product FAQ (issue 327): the answered questions staff marked "Show in product FAQ", and the
// FAQPage JSON-LD built from the same rows.
const ATTACK = "</script><script>window.__faq_attack = 1</script><b>bold</b>";
const FAQ_ROWS = [
  {
    question: "Does it work with a Dahua NVR?",
    answer: "Yes, over ONVIF.\nAsk us before mixing brands.",
    answered_by: "Tania Rahman",
    faq: true,
  },
  { question: `Is it ${ATTACK} safe?`, answer: `Yes. ${ATTACK}`, faq: true },
  { question: "Can it record without an NVR?", answer: "Yes, on a microSD card." },
];

for (const prefix of ["", "/bn"]) {
  test(`product FAQ ${prefix || "/"}: the block shows the marked questions, and FAQPage says exactly what it shows`, async ({
    page,
    request,
  }) => {
    const handle = await handleOf(request, FAQ);
    await hook(request, "reviews/seed", { product_id: FAQ, questions: FAQ_ROWS });
    await revalidate(request, handle);
    const response = await page.goto(`${prefix}/${handle}`);

    const block = page.getByTestId("product-faq");
    await expect(
      block.getByRole("heading", {
        name: prefix ? "সাধারণ জিজ্ঞাসা" : "Frequently asked questions",
      }),
    ).toBeVisible();
    // Only the two marked questions, newest first; the third stays in the Questions tab only.
    const items = block.getByTestId("product-faq-item");
    await expect(items).toHaveCount(2);
    await expect(block).not.toContainText("Can it record without an NVR?");
    await expect(
      page.getByRole("tab", { name: prefix ? /প্রশ্ন \(/ : "Questions (3)" }),
    ).toBeVisible();

    // Markup in a question or answer is text: nothing ran, no element came from it.
    await expect(block.locator("b, script")).toHaveCount(0);
    expect(await page.evaluate(() => "__faq_attack" in window)).toBe(false);

    // What the block shows, opened: question, answer, who answered.
    const shown: { question: string; answer: string; by: string }[] = [];
    for (const item of await items.all()) {
      await item.locator("summary").click();
      shown.push({
        question: (await item.getByTestId("product-faq-question").textContent())!,
        answer: (await item.getByTestId("product-faq-answer").textContent())!,
        by: (await item.locator("p").last().textContent())!,
      });
    }
    expect(shown.map((s) => s.question).sort()).toEqual(
      [FAQ_ROWS[0]!.question, FAQ_ROWS[1]!.question].sort(),
    );
    const staff = shown.find((s) => s.question === FAQ_ROWS[0]!.question)!;
    expect(staff.answer).toBe(FAQ_ROWS[0]!.answer);
    expect(staff.by).toContain("Tania Rahman");

    // One FAQPage block, with exactly those questions and answers and nothing else.
    const blocks = await page.locator('main script[type="application/ld+json"]').allTextContents();
    const pages = blocks
      .map((b) => JSON.parse(b) as Record<string, unknown>)
      .filter((b) => b["@type"] === "FAQPage");
    expect(pages).toHaveLength(1);
    const entities = pages[0]!.mainEntity as {
      name: string;
      acceptedAnswer: { text: string; author: { "@type": string; name: string } };
    }[];
    expect(
      entities
        .map((e) => ({ question: e.name, answer: e.acceptedAnswer.text }))
        .sort((a, b) => a.question.localeCompare(b.question)),
    ).toEqual(
      shown
        .map(({ question, answer }) => ({ question, answer }))
        .sort((a, b) => a.question.localeCompare(b.question)),
    );
    for (const e of entities) {
      const row = shown.find((s) => s.question === e.name)!;
      expect(row.by).toContain(e.acceptedAnswer.author.name);
    }
    expect(entities.find((e) => e.name === FAQ_ROWS[0]!.question)!.acceptedAnswer.author).toEqual({
      "@type": "Person",
      name: "Tania Rahman",
    });
    expect(JSON.stringify(pages[0])).not.toContain("Can it record without an NVR?");

    // In the HTML the server sent, the attack text never closes a script element.
    const html = await response!.text();
    expect(html).not.toContain("</script><script>window.__faq_attack");
    expect(html).toContain("\\u003c/script>\\u003cscript>window.__faq_attack");

    expect(await axeViolations(page)).toEqual([]);
  });
}

test("a product with no marked question has no FAQ block and no FAQPage markup", async ({
  page,
  request,
}) => {
  const handle = await seed(request);
  await page.goto(`/${handle}`);
  await expect(page.getByRole("tab", { name: "Questions (2)" })).toBeVisible();
  await expect(page.getByTestId("product-faq")).toHaveCount(0);
  const blocks = await page.locator('main script[type="application/ld+json"]').allTextContents();
  expect(blocks.some((b) => b.includes("FAQPage"))).toBe(false);
});
