import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against a running storefront: E2E_BASE_URL (default http://localhost:3000).
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

const THEME = /theme\.spec\.ts$/;
const FREE_DELIVERY_OFF = /free-delivery-off\.spec\.ts$/;
const BANNER_FEES = /banner-fees\.spec\.ts$/;
const FOOTER_SETTINGS = /footer-settings\.spec\.ts$/;
const FLASH_DEALS = /flash-deals\.spec\.ts$/;
const PACKAGE_BUILDER = /package-builder\.spec\.ts$/;
const PACKAGE_BUILDER_BANGLA = /package-builder-bangla\.spec\.ts$/;
const PACKAGE_BUILDER_GA4 = /package-builder-ga4\.spec\.ts$/;
const META_PIXEL = /meta-pixel\.spec\.ts$/;
const BUILDER_ACCOUNT = /builder-account\.spec\.ts$/;
const BUILDER_SHARE = /builder-share\.spec\.ts$/;
const SECURITY_ACCOUNT = /security-account\.spec\.ts$/;
const ACCOUNT_FIGMA_QA = /account-figma-qa\.spec\.ts$/;
const CAMPAIGNS = /campaigns\.spec\.ts$/;
const VISUAL = /visual\.spec\.ts$/;
const FEATURE_SWITCHES = /feature-switches\.spec\.ts$/;
const OUT_OF_STOCK_SETTINGS = /out-of-stock-settings\.spec\.ts$/;
const HERO_RULES = /hero-rules\.spec\.ts$/;
const LARGE_TEXT = /large-text\.spec\.ts$/;
const BACKEND_AWAY = /backend-away\.spec\.ts$/;
const SHOP_SETTINGS = [
  THEME,
  FREE_DELIVERY_OFF,
  BANNER_FEES,
  FOOTER_SETTINGS,
  FLASH_DEALS,
  PACKAGE_BUILDER,
  PACKAGE_BUILDER_BANGLA,
  PACKAGE_BUILDER_GA4,
  META_PIXEL,
  BUILDER_ACCOUNT,
  BUILDER_SHARE,
  SECURITY_ACCOUNT,
  ACCOUNT_FIGMA_QA,
  CAMPAIGNS,
  VISUAL,
  FEATURE_SWITCHES,
  OUT_OF_STOCK_SETTINGS,
  HERO_RULES,
  LARGE_TEXT,
  BACKEND_AWAY,
];

// CI runs three parts: "desktop" in one job, "mobile" and "settings" (the projects that change the
// whole shop, one after the other) side by side in another, each part on its own storefront and
// mock. Unset, everything runs in order on one storefront.
const PART = process.env.E2E_PART;
const PAGES = ["desktop", "mobile"];
if (PART && ![...PAGES, "settings"].includes(PART)) throw new Error(`E2E_PART: ${PART}?`);

const config = defineConfig({
  testDir: "./tests",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    // Cookie choice already made, so the consent banner (#269) never covers what a journey clicks.
    // consent.spec.ts starts without it.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(baseURL).origin,
          localStorage: [{ name: "tn_consent", value: "denied" }],
        },
      ],
    },
  },
  projects: [
    {
      name: "desktop",
      testIgnore: SHOP_SETTINGS,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      testIgnore: SHOP_SETTINGS,
      use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } },
    },
    // Theme & Layout changes the look of the whole shop, so it runs alone once the rest is done.
    {
      name: "theme",
      testMatch: THEME,
      dependencies: PART ? [] : PAGES,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Free-delivery off mutates shop-wide delivery settings, so it runs alone after theme.
    {
      name: "free-delivery-off",
      testMatch: FREE_DELIVERY_OFF,
      dependencies: ["theme"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Banner fees (issue 1544) change the delivery fees and the home banners shop-wide, so they
    // run alone after free-delivery-off (both write the mock's delivery settings).
    {
      name: "banner-fees",
      testMatch: BANNER_FEES,
      dependencies: ["free-delivery-off"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Switching a payment gateway changes the footer of the whole shop, so it runs last.
    {
      name: "footer-settings",
      testMatch: FOOTER_SETTINGS,
      dependencies: ["banner-fees"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // A flash deal changes the home page, listing prices and the sitemap, so it runs after them.
    {
      name: "flash-deals",
      testMatch: FLASH_DEALS,
      dependencies: ["footer-settings"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // The package builder switch adds links to the header, help and sitemap, so it runs last.
    {
      name: "package-builder",
      testMatch: PACKAGE_BUILDER,
      dependencies: ["flash-deals"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // বাংলা builder pages (issue 598): switches the builder on and off like the project above, so
    // it runs after it, never beside it (two files flipping the same shop switch race).
    {
      name: "package-builder-bangla",
      testMatch: PACKAGE_BUILDER_BANGLA,
      dependencies: ["package-builder"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Builder GA4 events (issue 569): switches the builder on and off too, so it runs after it.
    {
      name: "package-builder-ga4",
      testMatch: PACKAGE_BUILDER_GA4,
      dependencies: ["package-builder-bangla"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // The Meta Pixel (issue 558) changes the cookie banner of the whole shop, so it runs alone.
    {
      name: "meta-pixel",
      testMatch: META_PIXEL,
      dependencies: ["package-builder-ga4"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Campaigns and a flash deal change the offers hub and the sitemap, so they run last.
    // Saved packages and quotations in the account (issue 925): switches the builder on and off
    // like the two projects above, so it runs after them, never beside them.
    {
      name: "builder-account",
      testMatch: BUILDER_ACCOUNT,
      dependencies: ["meta-pixel"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Shared package links /b/{code} (issue 600): switches the builder on and off too.
    {
      name: "builder-share",
      testMatch: BUILDER_SHARE,
      dependencies: ["builder-account"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Security packages in the account and shared (issue 609): switches both builders on.
    {
      name: "security-account",
      testMatch: SECURITY_ACCOUNT,
      dependencies: ["builder-share"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Account pages against Figma at three widths (issue 925): also switches the builder on.
    {
      name: "account-figma-qa",
      testMatch: ACCOUNT_FIGMA_QA,
      dependencies: ["security-account"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "campaigns",
      testMatch: CAMPAIGNS,
      dependencies: ["account-figma-qa"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Screenshot baselines per palette (issue 364): publishes every palette, so it runs last.
    // One folder per platform; CI compares the Linux ones (e2e/README.md "Screenshot baselines").
    {
      name: "visual",
      testMatch: VISUAL,
      dependencies: ["campaigns"],
      snapshotPathTemplate: "{testDir}/visual-baselines/{platform}/{arg}{ext}",
      use: { ...devices["Desktop Chrome"] },
    },
    // Feature switches (#1426–#1430) hide whole features across the shop, so they run alone, last.
    {
      name: "feature-switches",
      testMatch: FEATURE_SWITCHES,
      dependencies: ["visual"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Out-of-stock settings (issue 817) reorder or hide products in every listing, so they run
    // alone, after everything else.
    {
      name: "out-of-stock-settings",
      testMatch: OUT_OF_STOCK_SETTINGS,
      dependencies: ["feature-switches"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Dynamic hero rules (issue 139) save home banners shop-wide, so they run alone, last. The
    // spec itself runs at 1440 and 390.
    {
      name: "hero-rules",
      testMatch: HERO_RULES,
      dependencies: ["out-of-stock-settings"],
      use: { ...devices["Desktop Chrome"] },
    },
    // Every page at 200 % text (issue 2514), with the package builder switched on.
    {
      name: "large-text",
      testMatch: LARGE_TEXT,
      dependencies: ["hero-rules"],
      use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } },
    },
    // The backend is away for every page (issue 1940), so this runs alone, last of all.
    {
      name: "backend-away",
      testMatch: BACKEND_AWAY,
      dependencies: ["large-text"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
});

// PART leaves out the others (a new project belongs to "settings").
export default {
  ...config,
  projects: config.projects!.filter(
    (p) => !PART || PART === (PAGES.includes(p.name!) ? p.name : "settings"),
  ),
};
