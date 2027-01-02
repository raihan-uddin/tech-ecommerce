import { expect, test } from "@playwright/test";
import { ok, staffApi } from "../api.ts";
import { staffState } from "../staff.ts";

// The minimum margin, the order alert addresses and the tracking links are the Owner's: the Manager
// reads them, and the cards say why nothing can be changed, in English and বাংলা.

test.use({ storageState: staffState("manager") });

const CARDS = {
  en: {
    note: "Only the Owner can change this.",
    tabs: [
      ["Pricing", "Minimum margin (%)", "Save"],
      ["Order alerts", "Order alert emails", "Save alert emails"],
      // Shown as text, not in a box.
      ["Couriers", "", "Save tracking links"],
    ],
  },
  bn: {
    note: "শুধু মালিক এটি বদলাতে পারেন।",
    tabs: [
      ["দাম", "ন্যূনতম মার্জিন (%)", "সেভ করুন"],
      ["অর্ডার অ্যালার্ট", "অর্ডার অ্যালার্টের ইমেইল", "অ্যালার্টের ইমেইল সেভ করুন"],
      ["কুরিয়ার", "", "ট্র্যাকিং লিংক সেভ করুন"],
    ],
  },
};

for (const [lang, { note, tabs }] of Object.entries(CARDS)) {
  test(`the Owner's cards are read-only for the Manager (${lang})`, async ({ page }) => {
    const { user } = await ok<{ user: { id: string } }>(
      await (await staffApi("manager")).get("/admin/users/me"),
    );
    await page.addInitScript(
      ([id, value]) => localStorage.setItem(`technova.admin.lang.${id}`, value!),
      [user.id, lang],
    );
    await page.goto("/app/settings/business", { waitUntil: "domcontentloaded" });
    for (const [tab, field, save] of tabs) {
      await page.getByRole("tab", { name: tab!, exact: true }).click();
      const panel = page.getByRole("tabpanel");
      if (field) await expect(panel.getByLabel(field)).toBeDisabled();
      else await expect(panel.getByRole("textbox")).toHaveCount(0);
      await expect(panel.getByText(note, { exact: true })).toBeVisible();
      await expect(panel.getByRole("button", { name: save!, exact: true })).toHaveCount(0);
    }
  });
}
