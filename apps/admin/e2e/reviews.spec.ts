import { expect, test, type Page } from "@playwright/test";

// Reviews & Q&A (issue 427, A11 145:1163) on the fake API (e2e/fake-reviews.mjs). Made-up people only.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const ALL = [
  "reviews.moderate",
  "content.publish",
  "customers.view",
  "catalogue.view",
  "theme.view",
];
const REVIEW = (n: number) => `prev_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const QUESTION = (n: number) => `pques_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, permissions: string[]) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role: "content_seo", permissions, hidden_menu: [] }),
  });
  await page.context().addCookies([
    {
      name: "__Host-tn_admin",
      value: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
}

type Row = { id: string; status: string; reply?: string; answer?: string };
type Fake = { writes: unknown[]; reviews: Row[]; questions: Row[] };
const state = async (): Promise<Fake> => (await fetch(`${fake}/fake/reviews`)).json();
/** Someone else, or the fake's own set-up. */
const meanwhile = (body: unknown) =>
  fetch(`${fake}/fake/reviews`, { method: "POST", body: JSON.stringify(body) });

const review = (page: Page, text: string) => page.getByTestId("review").filter({ hasText: text });
const question = (page: Page, text: string) =>
  page.getByTestId("question").filter({ hasText: text });
const tab = (page: Page, name: RegExp) => page.getByRole("tab", { name });
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

test.beforeEach(async ({ page }) => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test("the tabs count what waits; a review is approved, hidden and shown again", async ({
  page,
}) => {
  await as(page, ALL);
  await page.goto("/");
  await page.getByRole("link", { name: "Reviews & Q&A" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Reviews & Q&A" })).toBeVisible();
  for (const name of [
    /^Pending reviews 3$/,
    /^Unanswered questions 1$/,
    /^Published 2$/,
    /^Hidden$/,
    /^Blocked customers$/,
  ]) {
    await expect(tab(page, name)).toBeVisible();
  }
  const card = review(page, "Delivered next morning");
  await expect(card.getByRole("heading", { name: "Tanvir A." })).toBeVisible();
  await expect(card.getByRole("img", { name: "Rated 5 out of 5" })).toBeVisible();
  await expect(card).toContainText("Verified buyer");
  await expect(card.getByRole("link", { name: "Dome camera 4MP" })).toHaveAttribute(
    "href",
    "/catalogue/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P",
  );
  // A customer's link stays text.
  await expect(review(page, "cheap-phones").getByRole("link", { name: /cheap/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Settings for reviews/ })).toHaveAttribute(
    "href",
    /^https:\/\/admin\.[a-z0-9.-]+\/app\/settings\/theme$/,
  );
  await shot(page, "reviews-pending-1440");

  await card.getByRole("button", { name: "Approve: Tanvir A." }).click();
  await expect(page.getByText("Review approved.")).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(tab(page, /^Pending reviews 2$/)).toBeVisible();
  await expect(tab(page, /^Published 3$/)).toBeVisible();
  // The card with the pressed button is gone: the keyboard goes on from the list.
  await expect(page.getByRole("region", { name: "Reviews", exact: true })).toBeFocused();

  await tab(page, /^Published/).click();
  await expect(page).toHaveURL(/\?tab=published$/);
  await card.getByRole("button", { name: "Hide: Tanvir A." }).click();
  await expect(card).toHaveCount(0);
  await tab(page, /^Hidden/).click();
  await expect(card).toContainText("Hidden");
  await expect(review(page, "Not for me.")).toContainText("Rejected");
  await card.getByRole("button", { name: "Approve: Tanvir A." }).click();
  await expect(card).toHaveCount(0);
  expect((await state()).writes).toEqual([
    { id: REVIEW(1), status: "approved" },
    { id: REVIEW(1), status: "hidden" },
    { id: REVIEW(1), status: "approved" },
  ]);
});

test("a public reply: with the approval, changed later, and removed", async ({ page }) => {
  await as(page, ALL);
  await page.goto("/reviews");
  const card = review(page, "Good colours.");
  await card.getByRole("button", { name: "Reply publicly: Nusrat J." }).click();
  const box = card.getByLabel("Public reply");
  await expect(box).toBeFocused();
  const send = card.getByRole("button", { name: "Approve with this reply" });
  await expect(send).toBeDisabled();
  await box.fill("  Thank you, Nusrat.  ");
  await shot(page, "reviews-reply-1440");
  await send.click();
  await expect(card).toHaveCount(0);

  await page.goto("/reviews?tab=published");
  await expect(card).toContainText("Reply from the shop");
  await card.getByRole("button", { name: "Edit reply: Nusrat J." }).click();
  await card.getByLabel("Public reply").fill("Thanks!");
  await card.getByRole("button", { name: "Save reply" }).click();
  await expect(page.getByText("Reply saved.")).toBeVisible();
  await expect(card).toContainText("Thanks!");
  await card.getByRole("button", { name: "Edit reply: Nusrat J." }).click();
  await card.getByRole("button", { name: "Remove reply" }).click();
  await expect(card).not.toContainText("Reply from the shop");
  expect((await state()).writes).toEqual([
    { id: REVIEW(2), status: "approved", reply: "Thank you, Nusrat." },
    { id: REVIEW(2), reply: "Thanks!" },
    { id: REVIEW(2), reply: null },
  ]);
});

test("a question is answered under the person's own name and goes in the FAQ", async ({ page }) => {
  await as(page, ALL);
  await page.goto("/reviews?tab=unanswered");
  const card = question(page, "Can it record sound?");
  await expect(card).toContainText("asked by Imran H., 2 h ago");
  const publish = card.getByRole("button", { name: /^Publish answer/ });
  await expect(publish).toBeDisabled();
  await card.getByLabel("Answer", { exact: true }).fill("Yes, with a built-in mic.");
  await expect(card).toContainText("Customers will see: Test Shop");
  await card.getByLabel("Answer as").selectOption({ label: "My name (Nadia Karim)" });
  await expect(card).toContainText("Customers will see: Nadia Karim");
  await card.getByLabel("Show in the product FAQ").check();
  await shot(page, "reviews-unanswered-1440");
  await publish.click();
  await expect(page.getByText("Answer published.")).toBeVisible();
  await expect(page.getByText("No questions are waiting")).toBeVisible();

  await tab(page, /^Published/).click();
  await page.getByRole("radio", { name: "Questions" }).click();
  await expect(page).toHaveURL(/tab=published&kind=questions$/);
  await expect(card).toContainText("Answer from Nadia Karim");
  await expect(card).toContainText("In the product FAQ");
  await shot(page, "reviews-published-questions-1440");

  // A colleague's answer: changed text does not keep their name.
  const theirs = question(page, "Does it work outdoors?");
  await expect(theirs).toContainText("Answer from Rafi Hasan");
  await theirs.getByRole("button", { name: /^Edit answer/ }).click();
  await expect(theirs).toContainText("Customers will see: Rafi Hasan");
  await theirs.getByLabel("Answer", { exact: true }).fill("Yes: IP67.");
  await expect(theirs).toContainText("Customers will see: Test Shop");
  await theirs.getByRole("button", { name: "Save answer" }).click();
  await expect(theirs).toContainText("Answer from the shop");

  // Hidden before: published again as it was.
  await tab(page, /^Hidden/).click();
  await page.getByRole("radio", { name: "Questions" }).click();
  await question(page, "adapter")
    .getByRole("button", { name: /^Publish answer/ })
    .click();
  await expect(page.getByText("Nothing is hidden")).toBeVisible();
  expect((await state()).writes).toEqual([
    {
      id: QUESTION(1),
      status: "published",
      answer: "Yes, with a built-in mic.",
      answer_as: "staff",
      show_in_faq: true,
    },
    { id: QUESTION(2), answer: "Yes: IP67.", answer_as: "shop" },
    { id: QUESTION(3), status: "published" },
  ]);
});

test("without a name that can be shown, only the shop can be chosen", async ({ page }) => {
  await as(page, ALL);
  await meanwhile({ staffName: null });
  await page.goto("/reviews?tab=unanswered");
  const choice = page.getByLabel("Answer as");
  await expect(choice.locator("option", { hasText: "My name" })).toBeDisabled();
  await expect(page.getByText("add it to your profile")).toBeVisible();
});

test("bulk approve takes ten at a time and leaves out one that changed meanwhile", async ({
  page,
}) => {
  await as(page, ALL);
  await meanwhile({ fill: 12 });
  await page.goto("/reviews");
  await expect(tab(page, /^Pending reviews 15$/)).toBeVisible();
  const bulk = page.getByRole("button", { name: /^Bulk approve/ });
  await expect(bulk).toBeDisabled();
  await page.getByLabel("Select the reviews on this page (up to 10 at a time)").check();
  await expect(bulk).toHaveText("Bulk approve (10)");
  await expect(
    page.getByRole("checkbox", { name: /^Select the review by/, checked: false }),
  ).toHaveCount(5);
  await expect(page.getByLabel("Select the review by Buyer 12")).toBeDisabled();
  await page.getByLabel("Select the review by Customer").uncheck();
  await expect(bulk).toHaveText("Bulk approve (9)");
  await shot(page, "reviews-bulk-1440");

  // Its author edits one after it was read and ticked.
  await meanwhile({ change: { id: REVIEW(1), text: "Edited: see my own shop." } });
  await bulk.click();
  await expect(page.getByText("8 reviews approved.")).toBeVisible();
  await expect(page.getByText("1 not approved: changed meanwhile.")).toBeVisible();
  const edited = review(page, "Edited: see my own shop.");
  await expect(edited).toBeVisible();
  // Not ticked any more: it has to be read again.
  await expect(edited.getByRole("checkbox")).not.toBeChecked();
  await expect(tab(page, /^Pending reviews 7$/)).toBeVisible();
  expect((await state()).reviews.find((r) => r.id === REVIEW(1))?.status).toBe("pending");
});

test("an action on a review a colleague changed is refused and the list shows theirs", async ({
  page,
}) => {
  await as(page, ALL);
  await page.goto("/reviews");
  const card = review(page, "Good colours.");
  await expect(card).toBeVisible();
  await meanwhile({ change: { id: REVIEW(2), status: "hidden" } });
  await card.getByRole("button", { name: "Approve: Nusrat J." }).click();
  await expect(page.getByText("Not saved: someone else changed it first.")).toBeVisible();
  await expect(card).toHaveCount(0);
  const now = await state();
  expect(now.writes).toEqual([]);
  expect(now.reviews.find((r) => r.id === REVIEW(2))?.status).toBe("hidden");

  // A delete as well: the question is asked about what was on the screen.
  const other = review(page, "cheap-phones");
  await other.getByRole("button", { name: "Delete: Customer" }).click();
  await meanwhile({ change: { id: REVIEW(3), text: "Sorry, wrong shop. Good camera." } });
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(review(page, "Sorry, wrong shop.")).toBeVisible();
  expect((await state()).writes).toEqual([]);
});

test("text typed while a colleague answers is kept and never replaces their answer unseen", async ({
  page,
}) => {
  await as(page, ALL);
  await page.goto("/reviews?tab=unanswered");
  const card = question(page, "Can it record sound?");
  await card.getByLabel("Answer", { exact: true }).fill("No, it cannot.");
  await meanwhile({
    change: { id: QUESTION(1), status: "published", answer: "Yes, it can.", answered_by: null },
  });
  await card.getByRole("button", { name: /^Publish answer/ }).click();
  await expect(page.getByText("Not saved: someone else changed it first.")).toBeVisible();
  // It left the list, and the text is still here to copy.
  await expect(card).toContainText("This left the list while you were writing");
  await expect(card.getByLabel("Answer", { exact: true })).toHaveValue("No, it cannot.");
  await expect(card.getByRole("button", { name: /^Publish answer/ })).toHaveCount(0);
  await shot(page, "reviews-stale-1440");
  await card.getByRole("button", { name: "Drop my text" }).click();
  await expect(page.getByText("No questions are waiting")).toBeVisible();
  expect((await state()).questions.find((r) => r.id === QUESTION(1))?.answer).toBe("Yes, it can.");

  // On the same tab, their text is shown first; then the person decides.
  await page.goto("/reviews?tab=published");
  const reply = review(page, "Works as described.");
  await reply.getByRole("button", { name: /^Edit reply/ }).click();
  await reply.getByLabel("Public reply").fill("Thanks from all of us.");
  await meanwhile({ change: { id: REVIEW(4), reply: "Glad to hear it." } });
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(reply).toContainText("This changed while you were writing");
  await expect(reply).toContainText("Glad to hear it.");
  await reply.getByRole("button", { name: "Go on with my text" }).click();
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(reply).toContainText("Thanks from all of us.");
});

test("leaving a typed answer asks first; the search finds words and products", async ({ page }) => {
  await as(page, ALL);
  await page.goto("/reviews?tab=unanswered");
  const answer = page.getByLabel("Answer", { exact: true });
  await answer.fill("Yes");
  page.once("dialog", (d) => void d.dismiss());
  await tab(page, /^Published/).click();
  await expect(answer).toHaveValue("Yes");
  page.once("dialog", (d) => void d.accept());
  await tab(page, /^Pending/).click();
  await expect(page.getByTestId("review")).toHaveCount(3);

  await page.getByLabel("Search", { exact: true }).fill("bullet");
  await expect(page.getByTestId("review")).toHaveCount(1);
  await expect(page).toHaveURL(/\/reviews$/);
  await page.getByLabel("Search", { exact: true }).fill("nothing like it");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByTestId("review")).toHaveCount(3);
});

test("a second click or Enter right after an approval does not approve the next review", async ({
  page,
}) => {
  await as(page, ALL);
  // Cards of one height: the next Approve comes exactly where the last one was.
  await meanwhile({ fill: 6 });
  await page.goto("/reviews");
  const approve = (n: number) => page.getByRole("button", { name: `Approve: Buyer ${n}` });
  const approved = async () => (await state()).writes.length;
  await expect(approve(1)).toBeEnabled();
  await approve(1).scrollIntoViewIfNeeded();
  const box = (await approve(1).boundingBox())!;
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await page.mouse.click(...at);
  await page.waitForTimeout(150);
  await page.mouse.click(...at);
  await expect(approve(1)).toHaveCount(0);
  expect((await approve(2).boundingBox())!.y).toBe(box.y);
  await page.mouse.click(...at);
  await expect(approve(2)).toBeEnabled();
  expect(await approved()).toBe(1);

  // A double-click on Cancel: the card's own buttons come back under the pointer.
  const card = page.getByTestId("review").filter({ hasText: "Buyer 2" });
  await card.getByRole("button", { name: /^Reply publicly/ }).click();
  await card.getByRole("button", { name: "Cancel" }).dblclick();
  await expect(card.getByRole("button", { name: /^Reply publicly/ })).toBeVisible();
  expect(await approved()).toBe(1);

  await approve(2).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await expect(approve(2)).toHaveCount(0);
  await expect(approve(3)).toBeEnabled();
  expect(await approved()).toBe(2);
});

/** One button pressed again: sooner at the same spot is the rest of a double-click (issue 2499). */
const notDouble = (page: Page) => page.waitForTimeout(450);

test("a second click after a refusal does not approve the text that came instead", async ({
  page,
}) => {
  await as(page, ALL);
  await page.goto("/reviews");
  const approve = page.getByRole("button", { name: "Approve: Nusrat J." });
  await expect(approve).toBeEnabled();
  const box = (await approve.boundingBox())!;
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await meanwhile({ change: { id: REVIEW(2), text: "New words." } });
  await page.mouse.click(...at);
  await expect(review(page, "New words.")).toBeVisible();
  await page.waitForTimeout(150);
  expect(await approve.boundingBox()).toEqual(box);
  await page.mouse.click(...at);
  await expect(approve).toBeEnabled();
  expect((await state()).writes).toEqual([]);
  // Read, and decided: a new click is one.
  await notDouble(page);
  await page.mouse.click(...at);
  await expect(approve).toHaveCount(0);
  expect((await state()).writes).toEqual([{ id: REVIEW(2), status: "approved" }]);
});

test("while the cards settle, Tab still reaches each button and Enter does nothing", async ({
  page,
}) => {
  await as(page, ALL);
  await page.goto("/reviews");
  const next = page.getByRole("button", { name: "Approve: Nusrat J." });
  await expect(next).toBeEnabled();
  await page.getByRole("button", { name: "Approve: Tanvir A." }).focus();
  // The page's clock stands still from here: the wait does not end by itself.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => {
      await page.clock.runFor(10);
      return page.getByTestId("review").count();
    })
    .toBe(2);
  await expect(next).toHaveAttribute("aria-disabled", "true");
  const reached: string[] = [];
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press("Tab");
    reached.push(
      await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""),
    );
  }
  for (const name of ["Approve", "Hide", "Delete", "Block customer"]) {
    expect(reached).toContain(`${name}: Nusrat J.`);
  }
  await next.focus();
  await page.keyboard.press("Enter");
  expect((await state()).writes).toHaveLength(1);
  await page.clock.runFor(1000);
  await expect(next).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state()).writes.length).toBe(2);
});

test("Back after changing tabs asks before typed text is lost", async ({ page }) => {
  await as(page, ALL);
  await page.goto("/");
  await page.getByRole("link", { name: "Reviews & Q&A" }).first().click();
  await tab(page, /^Published/).click();
  await expect(page).toHaveURL(/tab=published$/);
  await tab(page, /^Unanswered/).click();
  const answer = page.getByLabel("Answer", { exact: true });
  await answer.fill("Yes, it can.");
  const asked: string[] = [];
  page.once("dialog", (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  await page.evaluate(() => history.back());
  await expect.poll(() => asked.length).toBe(1);
  await expect(page).toHaveURL(/tab=unanswered$/);
  await expect(answer).toHaveValue("Yes, it can.");
});

test("an action that closes a card asks before typed text is lost", async ({ page }) => {
  await as(page, ALL);
  await page.goto("/reviews?tab=unanswered");
  const card = question(page, "Can it record sound?");
  const answer = card.getByLabel("Answer", { exact: true });
  await answer.fill("Yes, it can.");
  const ask = page.getByRole("dialog", { name: "Drop what you typed?" });
  await card.getByRole("button", { name: /^Hide/ }).click();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(answer).toHaveValue("Yes, it can.");
  await card.getByRole("button", { name: /^Delete/ }).click();
  const remove = page.getByRole("dialog", { name: "Delete this for good?" });
  await expect(remove).toContainText("What you typed here is lost as well.");
  await remove.getByRole("button", { name: "Cancel" }).click();
  expect((await state()).writes).toEqual([]);
  await card.getByRole("button", { name: /^Hide/ }).click();
  await ask.getByRole("button", { name: "Drop it" }).click();
  await expect(page.getByText("No questions are waiting")).toBeVisible();
  expect((await state()).writes).toEqual([{ id: QUESTION(1), status: "hidden" }]);

  // Cancel in the reply form: asks when something was typed, then back to its button.
  await page.goto("/reviews");
  const reply = review(page, "Good colours.");
  const open = reply.getByRole("button", { name: /^Reply publicly/ });
  await open.click();
  await reply.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toBeFocused();
  await open.click();
  await reply.getByLabel("Public reply").fill("Thank you.");
  await notDouble(page);
  await reply.getByRole("button", { name: "Cancel" }).click();
  await ask.getByRole("button", { name: "Drop it" }).click();
  await expect(open).toBeFocused();
});

test("a card kept for its typed text stays in place and has the focus", async ({ page }) => {
  await as(page, ALL);
  await meanwhile({ fill: 12 });
  await page.goto("/reviews");
  const card = page.getByTestId("review").filter({ hasText: "Buyer 8" });
  await card.getByRole("button", { name: /^Reply publicly/ }).click();
  await card.getByLabel("Public reply").fill("Thank you.");
  const order = () => page.getByTestId("review").locator("h3").allInnerTexts();
  const before = await order();
  const { reviews } = (await state()) as { reviews: (Row & { author_name?: string })[] };
  const id = reviews.find((r) => r.author_name === "Buyer 8")!.id;
  await meanwhile({ change: { id, status: "hidden" } });
  await card.getByRole("button", { name: "Approve with this reply" }).click();
  const notice = card.getByRole("alert");
  await expect(notice).toContainText("This left the list");
  await expect(notice).toBeFocused();
  await expect(notice).toBeInViewport();
  expect(await order()).toEqual(before);
});

test("a colleague blocked the customer already: it says so, and the card shows it", async ({
  page,
}) => {
  await as(page, ALL);
  // A name written from right to left does not turn the rest of the line around.
  await meanwhile({ change: { id: REVIEW(2), author_name: "\u202eabc" } });
  await page.goto("/reviews");
  const card = review(page, "Good colours.");
  await expect(card.locator("h3 bdi")).toHaveText("\u202eabc");
  await card.getByRole("button", { name: /^Block customer/ }).click();
  await meanwhile({ block: REVIEW(2) });
  await page.getByRole("dialog").getByRole("button", { name: "Block" }).click();
  await expect(page.getByText("Someone else blocked this customer already.")).toBeVisible();
  await expect(card.getByText("Blocked", { exact: true })).toBeVisible();
});

test("delete asks first; a blocked customer is listed and unblocked", async ({ page }) => {
  await as(page, ALL);
  await page.goto("/reviews");
  const spam = review(page, "cheap-phones");
  const ask = page.getByRole("dialog", { name: "Delete this for good?" });
  await spam.getByRole("button", { name: /^Delete/ }).click();
  await expect(ask).toContainText("To block this customer as well, do that first.");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await spam.getByRole("button", { name: "Block customer: Customer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Block" }).click();
  await expect(spam).toContainText("Blocked");
  await expect(spam.getByRole("button", { name: /^Block customer/ })).toHaveCount(0);
  await spam.getByRole("button", { name: /^Delete/ }).click();
  await expect(ask).toContainText("cannot be brought back");
  await expect(ask).not.toContainText("To block this customer");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(spam).toBeVisible();
  await notDouble(page);
  await spam.getByRole("button", { name: /^Delete/ }).click();
  await ask.getByRole("button", { name: "Delete" }).click();
  await expect(spam).toHaveCount(0);

  await tab(page, /^Blocked/).click();
  const list = page.getByRole("region", { name: "Blocked customers" });
  await expect(list.getByRole("link", { name: "Karim Mia" }).first()).toHaveAttribute(
    "href",
    "/customers/cus_01JG3Z8Q4W5E6R7T8Y9W0V9001",
  );
  await shot(page, "reviews-blocked-1440");
  await list.getByRole("button", { name: "Unblock: Karim Mia" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Unblock" }).click();
  await expect(list.getByText("Karim Mia")).toHaveCount(0);
});

test("a role sees only what it may do, and the screen not at all without reviews.moderate", async ({
  page,
}) => {
  await as(page, ["reviews.moderate"]);
  await page.goto("/reviews?tab=blocked");
  // Without customers.view there is no blocked list: the pending tab instead, and no read of it.
  await expect(tab(page, /^Pending/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, /^Blocked/)).toHaveCount(0);
  await expect(page.getByTestId("review")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /^(Delete|Block customer)/ })).toHaveCount(0);
  await expect(page.getByTestId("review").getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Settings for reviews/ })).toHaveCount(0);

  // The role was changed meanwhile: the server says no, and the card says why.
  await as(page, ["orders.view"]);
  await review(page, "Good colours.").getByRole("button", { name: /^Hide/ }).click();
  await expect(review(page, "Good colours.").getByRole("alert")).toHaveText(
    "Your role does not allow this.",
  );
  expect((await state()).writes).toEqual([]);

  await page.goto("/reviews");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  await expect(page.getByTestId("review")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Reviews & Q&A" })).toHaveCount(0);
  const log: string[] = await (await fetch(`${fake}/log`)).json();
  expect(log.filter((l) => l.includes("review-blocks"))).toEqual([]);
});

test("a failed read and a lost answer say so, and keep what was typed", async ({ page }) => {
  await as(page, ALL);
  const fail = (path: string, method: string) =>
    fetch(`${fake}/fake/answer`, {
      method: "POST",
      body: JSON.stringify({ method, path, status: 503, body: {} }),
    });
  await page.goto("/reviews?tab=unanswered");
  const card = question(page, "Can it record sound?");
  await card.getByLabel("Answer", { exact: true }).fill("Yes, it can.");
  await fail(`/admin/questions/${QUESTION(1)}`, "POST");
  await card.getByRole("button", { name: /^Publish answer/ }).click();
  await expect(card.getByRole("alert")).toContainText("did not answer");
  await expect(card.getByLabel("Answer", { exact: true })).toHaveValue("Yes, it can.");
  await card.getByRole("button", { name: /^Publish answer/ }).click();
  await expect(page.getByText("Answer published.")).toBeVisible();

  await tab(page, /^Pending/).click();
  await page.getByLabel("Select the review by Nusrat J.").check();
  await fail("/admin/reviews/bulk/approve", "POST");
  await page.getByRole("button", { name: "Bulk approve (1)" }).click();
  await expect(page.getByRole("region").getByRole("alert")).toContainText("did not answer");
  await expect(page.getByTestId("review")).toHaveCount(3);
});

test("it works by keyboard, and fits 1280, a tablet and a phone", async ({ page }) => {
  await as(page, ALL);
  await page.goto("/reviews");
  await tab(page, /^Pending/).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, /^Unanswered/)).toBeFocused();
  await expect(page.getByTestId("question")).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  const approve = page.getByRole("button", { name: "Approve: Tanvir A." });
  await expect(approve).toBeEnabled();
  await approve.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Thank you.");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Approve with this reply" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Review approved.")).toBeVisible();
  expect((await state()).writes).toEqual([
    { id: REVIEW(1), status: "approved", reply: "Thank you." },
  ]);

  for (const width of [1280, 834, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const [name, path] of [
      ["pending", "/reviews"],
      ["unanswered", "/reviews?tab=unanswered"],
      ["published", "/reviews?tab=published&kind=questions"],
    ]) {
      await page.goto(path!);
      await expect(
        page.getByTestId(name === "pending" ? "review" : "question").first(),
      ).toBeVisible();
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(wide, `${path} at ${width}`).toBe(0);
      await shot(page, `reviews-${name}-${width}`);
    }
  }
});
