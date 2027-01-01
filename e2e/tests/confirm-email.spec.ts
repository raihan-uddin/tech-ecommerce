import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import en from "../../apps/storefront/messages/en.json" with { type: "json" };
import bn from "../../apps/storefront/messages/bn.json" with { type: "json" };
import { axeViolations } from "./helpers.ts";

// Confirm your email (issue 1588) on the mock Store API, which follows the backend's contract
// (e2e/mock/auth.ts): the notice in the account area, the page the emailed link opens, and an
// alert that waits for the confirmation. EN and /bn; desktop and mobile (playwright projects).
// The builder's "Email me this quote" part is in builder-account.spec.ts (the builder is off here).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** Test-only password for mock accounts (matches the 10+ characters with a digit rule). */
const PASSWORD = `camera-${"pass"}1`;
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

const TEXT = {
  en: {
    title: "Confirm your email address",
    again: "Send the link again",
    sent: "We've sent a link to the email on your account.",
    daily: "We've already sent several links to this address today.",
    rate: "Too many attempts. Please wait 15 minutes and try again.",
    heading: "Confirm your email",
    button: "Confirm email",
    done: "Your email address is confirmed.",
    already: "is already confirmed.",
    expired: "This link has expired or has already been used.",
    invalid: "This link is not complete.",
  },
  bn: {
    title: "আপনার ইমেইল ঠিকানা নিশ্চিত করুন",
    again: "লিংকটি আবার পাঠান",
    sent: "আপনার অ্যাকাউন্টের ইমেইলে একটি লিংক পাঠানো হয়েছে।",
    daily: "আজ এই ঠিকানায় কয়েকটি লিংক পাঠানো হয়ে গেছে।",
    rate: "অনেকবার চেষ্টা করা হয়েছে। 15 মিনিট পরে আবার চেষ্টা করুন।",
    heading: "আপনার ইমেইল নিশ্চিত করুন",
    button: "ইমেইল নিশ্চিত করুন",
    done: "আপনার ইমেইল ঠিকানা নিশ্চিত হয়েছে।",
    already: "আগেই নিশ্চিত করা হয়েছে।",
    expired: "এই লিংকের মেয়াদ শেষ হয়েছে",
    invalid: "লিংকটি সম্পূর্ণ নয়।",
  },
} as const;

/** A customer with an unconfirmed email, made straight on the mock (one link is sent). */
async function customer(request: APIRequestContext, withEmail = true) {
  const phone = newPhone();
  const email = `new${phone}@example.test`;
  const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
    data: { phone, password: PASSWORD },
  });
  const { token: registration } = (await reg.json()) as { token: string };
  await request.post(`${MOCK}/store/customers`, {
    headers: { authorization: `Bearer ${registration}` },
    data: { first_name: "Karim", last_name: "Ahmed", ...(withEmail && { email }) },
  });
  const login = await request.post(`${MOCK}/auth/customer/phonepass`, {
    data: { identifier: phone, password: PASSWORD },
  });
  return { phone, email, session: ((await login.json()) as { token: string }).token };
}

const signedIn = (page: Page, session: string, baseURL: string) =>
  page.context().addCookies([
    { name: "tn_auth", value: session, url: baseURL },
    { name: "tn_signed_in", value: "1", url: baseURL },
  ]);

const linkFor = async (request: APIRequestContext, email: string) =>
  (await (await request.get(`${MOCK}/__mock/email-confirm-token?email=${email}`)).json()) as {
    token: string;
    locale: string;
  };

const isConfirmed = async (request: APIRequestContext, session: string) =>
  (
    (await (
      await request.get(`${MOCK}/store/customers/me/email-confirmation`, {
        headers: { authorization: `Bearer ${session}` },
      })
    ).json()) as { confirmed: boolean }
  ).confirmed;

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

for (const locale of ["en", "bn"] as const) {
  const s = TEXT[locale];
  const at = (path: string) => `${locale === "bn" ? "/bn" : ""}${path}`;

  // Issue 2000: the link the Owner starts for an account without an email.
  test(`${locale}: the link to add an email asks for the account's mobile number`, async ({
    page,
    request,
  }) => {
    const { confirmEmail: m, auth } = locale === "bn" ? bn : en;
    const c = await customer(request, false);
    const made = await request.post(
      `${MOCK}/__mock/email-recovery?phone=${c.phone}&email=${encodeURIComponent(c.email)}`,
    );
    const { token } = (await made.json()) as { token: string };
    await page.goto(at(`/account/add-email#token=${token}`));
    await expect(page).toHaveURL((u) => u.pathname === at("/account/add-email") && !u.hash);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.addTitle);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    const main = page.locator("main");
    // Nothing about the account.
    await expect(main).not.toContainText(c.phone.slice(-4));
    await expect(main).not.toContainText(c.email);
    expect(await axeViolations(page)).toEqual([]);
    await noOverflow(page);

    const number = main.getByLabel(auth.phone);
    const button = main.getByRole("button", { name: m.addButton });
    await number.fill("0171");
    await button.click();
    await expect(main).toContainText(auth.phoneInvalid);
    await number.fill(newPhone());
    await button.click();
    await expect(main.getByRole("alert")).toContainText(m.addRefused);
    // The answer goes while the next try runs, so the same one is read out again.
    let answer = () => {};
    const held = new Promise<void>((done) => (answer = done));
    await page.route("**/account/add-email", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await button.click();
    await expect(main.getByRole("alert")).toHaveCount(0);
    answer();
    await expect(main.getByRole("alert")).toContainText(m.addRefused);
    await expect(button).toBeFocused();
    await page.unroute("**/account/add-email");
    await number.fill(c.phone);
    await button.click();
    await expect(main.getByRole("status")).toContainText(m.addDone);
    await main.getByRole("link", { name: m.addChoosePassword }).click();
    await expect(page).toHaveURL((u) => u.pathname === at("/account/forgot-password"));

    // Back: the link is used and no longer in the address, so the page says both possibilities.
    await page.goBack();
    await expect(main).toContainText(m.addNoLink);
    await expect(main.getByRole("link", { name: auth.signIn, exact: true })).toHaveAttribute(
      "href",
      at("/account/login"),
    );
  });

  test(`${locale}: the email was added but the answer got lost: pressing again says what to do`, async ({
    page,
    request,
  }) => {
    const { confirmEmail: m, account } = locale === "bn" ? bn : en;
    const c = await customer(request, false);
    const made = await request.post(
      `${MOCK}/__mock/email-recovery?phone=${c.phone}&email=${encodeURIComponent(c.email)}`,
    );
    const { token } = (await made.json()) as { token: string };
    await page.goto(at(`/account/add-email#token=${token}`));
    const main = page.locator("main");
    const button = main.getByRole("button", { name: m.addButton });
    await main.getByLabel((locale === "bn" ? bn : en).auth.phone).fill(c.phone);
    await page.route("**/account/add-email", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fetch(); // The shop adds the email; the page never gets this answer.
      await route.abort();
    });
    await button.click();
    await expect(main.getByRole("alert")).toContainText(account.saveError);
    await page.unroute("**/account/add-email");
    // The link is used now. The answer names "Forgot password?" for whoever added it already.
    await button.click();
    await expect(main.getByRole("alert")).toContainText(m.addRefused);
    expect(m.addRefused).toContain((locale === "bn" ? bn : en).auth.forgot);
  });

  test(`${locale}: without JavaScript the page to add an email says what to do`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(at("/account/add-email#token=any"));
    // Read as the browser shows it: `toContainText` leaves out what is in a <noscript>.
    expect(await page.locator("main noscript").innerText()).toContain(
      (locale === "bn" ? bn : en).confirmEmail.addNoScript,
    );
    await context.close();
  });

  test(`${locale}: the notice sends the link again, and says when to wait`, async ({
    page,
    request,
    baseURL,
  }) => {
    const c = await customer(request);
    await signedIn(page, c.session, baseURL!);
    for (const path of ["/account/profile", "/account/alerts", "/account"]) {
      await page.goto(at(path));
      const shown = page.getByTestId("confirm-email-notice");
      await expect(shown).toContainText(s.title);
      await expect(shown).toContainText(c.email);
    }
    const notice = page.getByTestId("confirm-email-notice");
    const button = notice.getByRole("button", { name: s.again });
    const status = notice.getByRole("status");

    // By keyboard; the focus stays on the button while the answer is announced.
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(status).toContainText(s.sent);
    await expect(button).toBeFocused();
    expect((await linkFor(request, c.email)).locale).toBe(locale);
    expect(await axeViolations(page)).toEqual([]);
    await noOverflow(page);

    // Registration sent one, so the third request is over the address's three a day; the
    // fourth meets the per-account limit, which names the wait.
    await button.click();
    await expect(button).not.toHaveAttribute("aria-busy", "true");
    await button.click();
    await expect(status).toContainText(s.daily);
    await button.click();
    await expect(status).toHaveText(s.rate);
  });

  test(`${locale}: the emailed link, signed out: the button confirms, once`, async ({
    page,
    request,
  }) => {
    const c = await customer(request);
    const { token } = await linkFor(request, c.email);
    const seen: { method: string; url: string; referer: string; body: string }[] = [];
    page.on("request", (r) =>
      seen.push({
        method: r.method(),
        url: r.url(),
        referer: r.headers().referer ?? "",
        body: r.postData() ?? "",
      }),
    );
    const link = at(`/account/confirm-email#token=${token}`);
    await page.goto(link);
    await expect(page).toHaveURL((u) => u.pathname === at("/account/confirm-email") && !u.hash);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(s.heading);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");

    // Opening the page (what a mail scanner does) uses nothing up.
    const button = page.getByRole("button", { name: s.button });
    await expect(button).toBeEnabled();
    expect(await isConfirmed(request, c.session)).toBe(false);
    expect(await axeViolations(page)).toEqual([]);
    await noOverflow(page);

    await button.focus();
    await page.keyboard.press("Enter");
    const result = page.locator("main").getByRole("status");
    await expect(result).toContainText(s.done);
    // The form is gone: the answer has the focus.
    expect(await result.evaluate((el) => el.parentElement === document.activeElement)).toBe(true);
    expect(await isConfirmed(request, c.session)).toBe(true);
    expect(new URL(page.url()).hash).toBe("");

    // The token was in one request only: the button's own POST body.
    expect(seen.filter((r) => r.url.includes(token) || r.referer.includes(token))).toEqual([]);
    const carrying = seen.filter((r) => r.body.includes(token));
    expect(carrying).toHaveLength(1);
    expect(new URL(carrying[0]!.url).pathname).toBe(at("/account/confirm-email"));
    // No analytics or other third party on this page.
    const host = new URL(page.url()).host;
    expect(
      seen.map((r) => new URL(r.url)).filter((u) => /^http/.test(u.protocol) && u.host !== host),
    ).toEqual([]);

    // The same link again, signed out: used up.
    await page.goto("about:blank");
    await page.goto(link);
    await page.getByRole("button", { name: s.button }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText(s.expired);
    await expect(page.getByTestId("send-confirm-link")).toHaveCount(0);
  });

  test(`${locale}: signed in: a replaced link offers a new one; then confirmed, then already confirmed`, async ({
    page,
    request,
    baseURL,
  }) => {
    const c = await customer(request);
    await signedIn(page, c.session, baseURL!);
    const old = await linkFor(request, c.email);
    await request.post(`${MOCK}/store/customers/me/email-confirmation`, {
      headers: { authorization: `Bearer ${c.session}` },
      data: { locale },
    });
    const main = page.locator("main");
    await page.goto(at(`/account/confirm-email#token=${old.token}`));
    await page.getByRole("button", { name: s.button }).click();
    await expect(main.getByRole("alert")).toContainText(s.expired);
    // Where the new link goes: the account's address now, not one an email change was meant for.
    await expect(main).toContainText(c.email);
    await main.getByRole("button", { name: s.again }).click();
    await expect(main.getByTestId("send-confirm-link").getByRole("status")).toContainText(s.sent);

    // The new link pasted into the same tab: only the fragment changes, and the page starts again.
    const fresh = await linkFor(request, c.email);
    await page.goto(at(`/account/confirm-email#token=${fresh.token}`));
    await page.getByRole("button", { name: s.button }).click();
    await expect(main.getByRole("status")).toContainText(s.done);
    await expect(page).toHaveURL((u) => !u.hash);

    await page.goto("about:blank");
    await page.goto(at(`/account/confirm-email#token=${fresh.token}`));
    await page.getByRole("button", { name: s.button }).click();
    await expect(main.getByRole("status")).toContainText(s.already);
    await expect(main.getByRole("status")).toContainText(c.email);

    // Nothing left to ask for in the account.
    await page.goto(at("/account"));
    await expect(main.getByRole("heading", { level: 1 })).toBeAttached();
    await expect(page.getByTestId("confirm-email-notice")).toHaveCount(0);
  });

  test(`${locale}: a cut-off or missing token says so, with no button to press`, async ({
    page,
    request,
  }) => {
    const c = await customer(request);
    const { token } = await linkFor(request, c.email);
    for (const hash of [`#token=${token.slice(0, 20)}`, ""]) {
      await page.goto("about:blank");
      await page.goto(at(`/account/confirm-email${hash}`));
      await expect(page.locator("main").getByRole("alert")).toContainText(s.invalid);
      await expect(page.getByRole("button", { name: s.button })).toHaveCount(0);
      await expect(page).toHaveURL((u) => !u.hash);
    }
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("registering on /bn asks for the link in Bangla", async ({ page, request }) => {
  const phone = newPhone();
  const email = `bn${phone}@example.test`;
  await page.goto("/bn/account/register");
  const form = page.locator("main form").filter({ has: page.locator('[name="terms"]') });
  await form.locator('[name="first_name"]').fill("Karim");
  await form.locator('[name="phone"]').fill(phone);
  await form.locator('[name="email"]').fill(email);
  await form.locator('[name="password"]').fill(PASSWORD);
  await form.locator('[name="terms"]').check();
  await form.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.endsWith("/register"));
  expect((await linkFor(request, email)).locale).toBe("bn");
});

test("a signed-in alert goes to the account's email: it says so, or why it waits", async ({
  page,
  request,
  baseURL,
}) => {
  const c = await customer(request);
  await signedIn(page, c.session, baseURL!);
  const set = async (email: string) => {
    await page.goto("/uniview-ipc2101-3mp");
    const form = page.getByRole("form", { name: "Price alert" });
    await form.getByRole("textbox", { name: "Alert price in taka" }).fill("2000");
    await form.getByRole("textbox", { name: "Email" }).fill(email);
    await form.getByRole("button", { name: "Set alert" }).click();
    await expect(page.getByTestId("price-alert")).toContainText("৳2,000 or lower");
  };
  await set(c.email);
  const note = page.getByTestId("price-alert").getByTestId("alert-own");
  await expect(note).toContainText("once it is confirmed");
  await expect(note.getByRole("link")).toHaveAttribute("href", "/account/profile");
  expect(await axeViolations(page)).toEqual([]);

  await request.post(`${MOCK}/__mock/confirm-email?email=${c.email}`);
  const waitsFor = async (email: string) =>
    (
      (await (await request.get(`${MOCK}/__mock/demand-emails`)).json()) as { emails: string[] }
    ).emails.includes(email);
  await set(c.email);
  await expect(note).toHaveCount(0);
  // Another address typed (issue 1718): the alert still goes to the account's.
  await set(`other-${c.email}`);
  await expect(note).toContainText(`this goes to your account's email, ${c.email}.`);
  expect(await waitsFor(c.email)).toBe(true);
  expect(await waitsFor(`other-${c.email}`)).toBe(false);
});

for (const locale of ["en", "bn"] as const) {
  const s = (locale === "bn" ? bn : en).account;
  const at = (path: string) => `${locale === "bn" ? "/bn" : ""}${path}`;

  test(`${locale}: alert emails are turned off and on in the account (issue 1718)`, async ({
    page,
    request,
    baseURL,
  }) => {
    const c = await customer(request);
    await signedIn(page, c.session, baseURL!);
    await page.goto(at("/account/profile"));
    const section = page.getByRole("region", { name: s.emails });
    await expect(section).toContainText(s.emails_confirm);
    await expect(section.getByRole("button")).toHaveCount(0);

    await request.post(`${MOCK}/__mock/confirm-email?email=${c.email}`);
    await page.reload();
    await expect(section).toContainText(s.alertEmailsOn);
    await section.getByRole("button", { name: s.alertEmailsTurnOff }).focus();
    await page.keyboard.press("Enter");
    await expect(section.getByRole("status")).toHaveText(s.emails_saved);
    await expect(section).toContainText(s.alertEmailsOff);
    await expect(section.getByRole("button", { name: s.alertEmailsTurnOn })).toBeFocused();
    expect(await axeViolations(page)).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.reload(); // kept
    await expect(section).toContainText(s.alertEmailsOff);
    await section.getByRole("button", { name: s.alertEmailsTurnOn }).click();
    await expect(section).toContainText(s.alertEmailsOn);

    // Review requests have their own switch (issue 1738).
    await section.getByRole("button", { name: s.reviewEmailsTurnOff }).click();
    await expect(section).toContainText(s.reviewEmailsOff);
    await page.reload();
    await expect(section).toContainText(s.reviewEmailsOff);
    await expect(section).toContainText(s.alertEmailsOn);
  });
}

test("the alert email switch works without JavaScript", async ({ browser, request, baseURL }) => {
  const c = await customer(request);
  await request.post(`${MOCK}/__mock/confirm-email?email=${c.email}`);
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  await signedIn(page, c.session, baseURL!);
  await page.goto("/account/profile");
  const section = page.getByRole("region", { name: en.account.emails });
  await section.getByRole("button", { name: en.account.alertEmailsTurnOff }).click();
  await expect(section).toContainText(en.account.alertEmailsOff);
  await page.goto("/account/profile"); // kept
  await expect(section).toContainText(en.account.alertEmailsOff);
  await context.close();
});

test("Skip to content keeps the link before confirming, and the answer after", async ({
  page,
  request,
}) => {
  const c = await customer(request);
  const { token } = await linkFor(request, c.email);
  await page.goto(`/account/confirm-email#token=${token}`);
  await expect(page).toHaveURL((u) => !u.hash);
  let loads = 0;
  page.on("load", () => loads++);
  const skip = async () => {
    await page.getByRole("link", { name: "Skip to content" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL((u) => u.hash === "#main");
    await page.waitForTimeout(300); // a reload would start within this
  };
  await skip();
  await page.getByRole("button", { name: TEXT.en.button }).click();
  const result = page.locator("main").getByRole("status");
  await expect(result).toContainText(TEXT.en.done);
  // Away from the answer's own focus, so the skip link changes the fragment again.
  await page.evaluate(() => history.replaceState(null, "", location.pathname));
  await skip();
  await expect(result).toContainText(TEXT.en.done);
  expect(loads).toBe(0);
});

test("signed in as someone else: the link confirms its own account, without naming it", async ({
  page,
  request,
  baseURL,
}) => {
  const [owner, visitor] = [await customer(request), await customer(request)];
  await signedIn(page, visitor.session, baseURL!);
  const { token } = await linkFor(request, owner.email);
  await page.goto(`/account/confirm-email#token=${token}`);
  await page.getByRole("button", { name: TEXT.en.button }).click();
  const main = page.locator("main");
  await expect(main.getByRole("status")).toHaveText(
    "This link was for another account. Its email address is now confirmed.",
  );
  await expect(main).not.toContainText(owner.email);
  expect(await isConfirmed(request, owner.session)).toBe(true);
  expect(await isConfirmed(request, visitor.session)).toBe(false);
});

// Issue 2112: an email that is confirmed, but not from inside the account, can be confirmed
// again on My Orders; that is what adds orders placed without signing in to the account.
for (const locale of ["en", "bn"] as const) {
  test(`${locale}: My Orders offers the link that adds earlier orders; opened signed in, it says so`, async ({
    page,
    request,
    baseURL,
  }) => {
    const bn = locale === "bn";
    const at = (path: string) => (bn ? `/bn${path}` : path);
    const c = await customer(request);
    await request.post(`${MOCK}/__mock/confirm-email?email=${c.email}&holder=0`);
    await signedIn(page, c.session, baseURL!);
    const main = page.locator("main");
    const notice = page.getByTestId("confirm-email-notice");

    // Confirmed: the other account pages ask for nothing.
    await page.goto(at("/account"));
    await expect(main.getByRole("heading", { level: 1 })).toBeAttached();
    await expect(notice).toHaveCount(0);

    await page.goto(at("/account/orders"));
    await expect(notice).toContainText(bn ? "আপনার আগের অর্ডার যোগ করুন" : "Add your earlier orders");
    await expect(notice).toContainText(c.email);
    await notice
      .getByRole("button", { name: bn ? "আমাকে লিংক পাঠান" : "Send me the link" })
      .click();
    await expect(notice.getByRole("status")).toContainText(TEXT[locale].sent);
    await noOverflow(page);

    const link = await linkFor(request, c.email);
    await page.goto(at(`/account/confirm-email#token=${link.token}`));
    await page.getByRole("button", { name: TEXT[locale].button }).click();
    await expect(main.getByRole("status")).toContainText(
      bn ? "সেগুলো “আমার অর্ডার” পেজে দেখা যাবে" : "those orders will appear under My Orders",
    );

    await page.goto(at("/account/orders"));
    await expect(main.getByRole("heading", { level: 1 })).toBeAttached();
    await expect(notice).toHaveCount(0);
  });
}

test("a link opened without a sign-in confirms the email and says how earlier orders are added", async ({
  page,
  request,
}) => {
  const c = await customer(request);
  const link = await linkFor(request, c.email);
  await page.goto(`/account/confirm-email#token=${link.token}`);
  await page.getByRole("button", { name: TEXT.en.button }).click();
  await expect(page.locator("main").getByRole("status")).toContainText(
    "sign in and ask for a new link there",
  );
});
