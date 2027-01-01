import { expect, test } from "@playwright/test";
import { createProduct, ok, staffApi, storeApi, throwawaySecret } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Reviews & questions, as the Sales / Showroom role. Issue 326: ten reviews ticked and approved
// in one go (the ten reviews come from the seed, seed-staff.cjs). Issue 327: a customer's question
// is answered, the unanswered count drops, and "Show in product FAQ" puts it in the store's FAQ.

test.use({ storageState: staffState("sales_showroom") });

type Review = { id: string; text: string; status: string };

const seeded = async (api: Awaited<ReturnType<typeof staffApi>>) => {
  const { reviews } = await ok<{ reviews: Review[] }>(
    await api.get("/admin/reviews?q=E2E%20review&limit=100"),
  );
  return reviews.filter((r) => r.text.startsWith("E2E review "));
};

/** A new product, and a question about it from a customer who signs up (questions need an account). */
async function askQuestion(owner: Awaited<ReturnType<typeof staffApi>>) {
  const store = await storeApi(owner);
  const stamp = Date.now();
  const product = await createProduct(owner, { sku: `E2E-FAQ-${stamp}`, manageInventory: false });
  const phone = `017${String(stamp).slice(-8)}`;
  const password = throwawaySecret();
  const { token } = await ok<{ token: string }>(
    await store.post("/auth/customer/phonepass/register", { data: { phone, password } }),
  );
  const customer = { authorization: `Bearer ${token}` };
  await ok(
    await store.post("/store/customers", {
      headers: customer,
      data: { email: `${phone}@e2e.invalid`, first_name: "Salma", last_name: "Khatun" },
    }),
  );
  const { token: session } = await ok<{ token: string }>(
    await store.post("/auth/customer/phonepass", { data: { identifier: phone, password } }),
  );
  const question = `E2E question ${stamp}: does it work with an NVR?`;
  await ok(
    await store.post(`/store/products/${product.id}/questions`, {
      headers: { authorization: `Bearer ${session}` },
      data: { question },
    }),
  );
  return { store, product, question, stamp };
}

test("ticks ten reviews and approves them together", async ({ page }) => {
  const owner = await staffApi("owner");
  // The same start on a first run and on a retry: all ten rejected, none approved.
  const before = await seeded(owner);
  expect(before).toHaveLength(10);
  for (const r of before) {
    await ok(await owner.post(`/admin/reviews/${r.id}`, { data: { status: "rejected" } }));
  }

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/reviews");
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Rejected" }).click();
  await page.getByPlaceholder("Search text or product").fill("E2E review");
  await expect(page.getByTestId("moderation-row")).toHaveCount(10);

  const approve = page.getByRole("button", { name: /^Approve selected/ });
  await expect(approve).toBeDisabled();
  await page.getByLabel("Select the reviews on this page (up to 10)").click();
  await expect(approve).toHaveText("Approve selected (10)");
  await approve.click();

  await expect(page.getByText("10 approved").first()).toBeVisible();
  await expect(page.getByTestId("moderation-row")).toHaveCount(0);
  await expect
    .poll(async () => (await seeded(owner)).filter((r) => r.status === "approved").length)
    .toBe(10);
});

test("answers a question, the unanswered count drops, and the FAQ switch puts it in the store's FAQ", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const { store, product, question, stamp } = await askQuestion(owner);
  const faq = async () =>
    ok<{ questions: { question: string; answer: string; answered_by: string | null }[] }>(
      await store.get(`/store/products/${product.id}/questions?faq=1`),
    );
  const waiting = async () =>
    (await ok<{ count: number }>(await owner.get("/admin/questions?status=pending&limit=1"))).count;
  const before = await waiting();
  expect(before).toBeGreaterThan(0);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/reviews");
  // The same number on the menu link and on the tab.
  const menuBadge = () =>
    page
      .locator('a[href="/app/reviews"]')
      .first()
      .evaluate((a) => getComputedStyle(a, "::after").content);
  await expect.poll(menuBadge).toBe(`"${before}"`);
  await expect(page.getByTestId("unanswered-count")).toHaveText(String(before));

  await page.getByRole("tab", { name: /^Questions/ }).click();
  await page.getByPlaceholder("Search text or product").fill(`E2E question ${stamp}`);
  const row = page.getByTestId("moderation-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(question);
  // Not answered yet: it cannot be in the FAQ.
  const faqSwitch = row.getByLabel("Show in product FAQ");
  await expect(faqSwitch).toBeDisabled();
  await row.getByLabel("Answer shown on the product page").fill("Yes, over ONVIF.");
  await row.getByRole("button", { name: "Answer and publish" }).click();
  await expect(page.getByText("Saved").first()).toBeVisible();

  // One fewer waiting, on the tab and on the menu link.
  await expect.poll(waiting).toBe(before - 1);
  if (before > 1) {
    await expect(page.getByTestId("unanswered-count")).toHaveText(String(before - 1));
    await expect.poll(menuBadge).toBe(`"${before - 1}"`);
  } else {
    await expect(page.getByTestId("unanswered-count")).toHaveCount(0);
    await expect.poll(menuBadge).toBe("none");
  }

  // Answered: on the product page, not in its FAQ until the switch is on.
  expect((await faq()).questions).toEqual([]);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Answered" }).click();
  await expect(row).toHaveCount(1);
  await expect(faqSwitch).toBeEnabled();
  await expect(faqSwitch).toHaveAttribute("aria-checked", "false");
  await faqSwitch.click();
  await expect(faqSwitch).toHaveAttribute("aria-checked", "true");
  await expect
    .poll(async () => (await faq()).questions)
    .toEqual([
      expect.objectContaining({ question, answer: "Yes, over ONVIF.", answered_by: null }),
    ]);
});

type Saved = Review & { reply: string | null };

test("a review changed meanwhile is not saved over, and the typed reply is kept", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const [one, two, three] = await seeded(owner);
  const set = async (r: Review, data: Record<string, unknown>) =>
    ok(await owner.post(`/admin/reviews/${r.id}`, { data }));
  const now = async (r: Review) => ((await seeded(owner)) as Saved[]).find((x) => x.id === r.id)!;
  for (const r of await seeded(owner)) await set(r, { status: "rejected", reply: null });
  const changed =
    "Nothing was saved: this review was changed meanwhile. Read it again, then decide.";

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/reviews");
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "All statuses" }).click();
  await page.getByPlaceholder("Search text or product").fill("E2E review");
  const row = (r: Review) => page.getByTestId("moderation-row").filter({ hasText: r.text });
  await expect(page.getByTestId("moderation-row")).toHaveCount(10);

  // A colleague approved it with a reply while this one was typed. Their reply is shown next to the typed one.
  const first = row(one!);
  const box = first.getByLabel("Public reply from the shop (optional)");
  await box.fill("Thank you from all of us.");
  await set(one!, { status: "approved", reply: "Glad to hear it." });
  await first.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(changed).first()).toBeVisible();
  await expect(first.getByText("Approved", { exact: true })).toBeVisible();
  await expect(first.getByTestId("saved-now")).toHaveText(
    "The saved text is now: Glad to hear it.",
  );
  await expect(box).toHaveValue("Thank you from all of us.");
  expect((await now(one!)).reply).toBe("Glad to hear it.");
  // Read again and decided: now it is saved.
  await first.getByRole("button", { name: "Save text" }).click();
  await expect.poll(async () => (await now(one!)).reply).toBe("Thank you from all of us.");
  await expect(first.getByTestId("saved-now")).toHaveCount(0);

  await set(one!, { status: "hidden" });
  await first.getByRole("button", { name: "Reject" }).click();
  await expect(first.getByText("Hidden", { exact: true })).toBeVisible();
  expect((await now(one!)).status).toBe("hidden");

  // Two ticked, one changed: the other is approved, and the changed one is not ticked any more.
  await row(two!).getByLabel("Select this review").click();
  await row(three!).getByLabel("Select this review").click();
  await set(three!, { status: "hidden" });
  await page.getByRole("button", { name: "Approve selected (2)" }).click();
  await expect(page.getByText("1 not approved: changed meanwhile.").first()).toBeVisible();
  await expect(row(two!).getByText("Approved", { exact: true })).toBeVisible();
  await expect(row(three!).getByLabel("Select this review")).not.toBeChecked();
  expect((await now(three!)).status).toBe("hidden");

  // In a list it left meanwhile, the text stays to be copied, in বাংলা as well.
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Hidden" }).click();
  await expect(page.getByTestId("moderation-row")).toHaveCount(2);
  await page.getByRole("button", { name: "বাংলা", exact: true }).first().click();
  const last = row(three!);
  await last.getByRole("textbox").fill("ধন্যবাদ।");
  await set(three!, { status: "approved" });
  await last.getByRole("button", { name: "আবার দেখান" }).click();
  await expect(
    page
      .getByText("কিছু সেভ হয়নি: এর মধ্যে এই রিভিউটি বদলানো হয়েছে। আবার পড়ে দেখুন, তারপর সিদ্ধান্ত নিন।")
      .first(),
  ).toBeVisible();
  await expect(last.getByRole("alert")).toContainText("তালিকা থেকে চলে গেছে");
  await expect(last.getByRole("textbox")).toHaveValue("ধন্যবাদ।");
  await last.getByRole("button", { name: "আমার লেখা বাদ দিন" }).click();
  await expect(last).toHaveCount(0);
});

test("a question answered meanwhile keeps that answer, and the typed one", async ({ page }) => {
  const owner = await staffApi("owner");
  const { question, stamp } = await askQuestion(owner);
  const saved = async () =>
    (
      await ok<{ questions: { id: string; answer: string | null }[] }>(
        await owner.get(`/admin/questions?q=E2E%20question%20${stamp}`),
      )
    ).questions[0]!;

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/reviews");
  await page.getByRole("tab", { name: /^Questions/ }).click();
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "All statuses" }).click();
  await page.getByPlaceholder("Search text or product").fill(`E2E question ${stamp}`);
  const row = page.getByTestId("moderation-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(question);
  const box = row.getByLabel("Answer shown on the product page");
  await box.fill("No.");
  await ok(
    await owner.post(`/admin/questions/${(await saved()).id}`, {
      data: { status: "published", answer: "Yes, over ONVIF." },
    }),
  );
  await row.getByRole("button", { name: "Answer and publish" }).click();
  await expect(
    page
      .getByText(
        "Nothing was saved: this question was changed meanwhile. Read it again, then decide.",
      )
      .first(),
  ).toBeVisible();
  await expect(row.getByTestId("saved-now")).toHaveText("The saved text is now: Yes, over ONVIF.");
  await expect(box).toHaveValue("No.");
  expect((await saved()).answer).toBe("Yes, over ONVIF.");
});

test("the next review waits a moment after one is approved, and typed text is not dropped unasked", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const all = await seeded(owner);
  for (const r of all) {
    await ok(
      await owner.post(`/admin/reviews/${r.id}`, { data: { status: "rejected", reply: null } }),
    );
  }
  const statuses = async (status: string) =>
    (await seeded(owner)).filter((r) => r.status === status).length;

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/reviews");
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Rejected" }).click();
  await page.getByPlaceholder("Search text or product").fill("E2E review");
  const rows = page.getByTestId("moderation-row");
  await expect(rows).toHaveCount(10);
  const approve = page.getByRole("button", { name: "Approve", exact: true }).first();
  await expect(approve).toBeEnabled();
  const box = (await approve.boundingBox())!;
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
  // Single clicks, not a double-click: the browser does not count them together.
  await page.mouse.click(...at);
  await expect(rows).toHaveCount(9);
  expect((await approve.boundingBox())!.y).toBe(box.y);
  await page.mouse.click(...at);
  await expect(approve).toBeEnabled();
  expect(await statuses("approved")).toBe(1);

  // Refused, because a colleague changed it: a second click does not approve what came instead.
  const changed = (await seeded(owner)).find((r) => r.status === "rejected")!;
  const own = rows.filter({ hasText: changed.text });
  const again = own.getByRole("button", { name: "Approve", exact: true });
  await again.scrollIntoViewIfNeeded();
  const spot = (await again.boundingBox())!;
  const there = [spot.x + spot.width / 2, spot.y + spot.height / 2] as const;
  await ok(await owner.post(`/admin/reviews/${changed.id}`, { data: { reply: "A reply." } }));
  await page.mouse.click(...there);
  await expect(own.getByRole("textbox")).toHaveValue("A reply.");
  await page.waitForTimeout(150);
  await page.mouse.click(...there);
  // It waits, and can still be reached by the keyboard.
  await again.focus();
  await expect(again).toBeFocused();
  await expect(again).toBeEnabled();
  expect(await statuses("approved")).toBe(1);

  // Hide and Reject ask when something was typed.
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Approved" }).click();
  await expect(rows).toHaveCount(1);
  const text = rows.getByRole("textbox");
  await text.fill("Thank you.");
  const ask = page.getByRole("alertdialog");
  for (const name of ["Hide", "Reject"]) {
    await rows.getByRole("button", { name, exact: true }).click();
    await expect(ask).toContainText("Drop what you typed?");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(text).toHaveValue("Thank you.");
  }
  expect(await statuses("approved")).toBe(1);
  await rows.getByRole("button", { name: "Hide", exact: true }).click();
  await ask.getByRole("button", { name: "Drop it" }).click();
  await expect(rows).toHaveCount(0);
  expect(await statuses("hidden")).toBe(1);
});
