// #1874: no product text promises fire doors, a safe exit, or says fail-safe / fail-secure.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { powerCutWordings, safetyWordings } from "@technova/clients/safety-wording";
import { describe, expect, it } from "vitest";
import { loadOwnCopy } from "../src/copy.ts";
import { draftRowProblems } from "../src/copy-drafts.ts";
import { parseCsv } from "../src/csv.ts";
import { researchProblems } from "../src/research.ts";
import { research } from "./fixtures.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

describe("safetyWordings", () => {
  it.each([
    "Behaviour: Fail-safe, releases when power is removed",
    "Electromagnetic lock (fail secure)",
    "A failsafe lock",
    "The lock fails safe",
    "A strike that fails secure",
    "A failing safe lock",
    "Fast exit in emergencies",
    "Fire-safe lock",
    "Panic exit",
    "অগ্নি নিরাপত্তা দরজা",
    "Fail\u2011safe lock",
    "Fail\u2013safe lock",
    "Fail \u2014 safe lock",
    "Fail\u00adsafe lock",
    "Door types: Wood, metal, fire-rated",
    "Door types: Wood, metal, fireproof",
    "Fire\u2011rated door lock",
    "A fire-rated magnetic lock",
    "Fire-resistant doors",
    "Works with wood, metal, glass and fire doors",
    "Works with fire and metal doors",
    "Releases when power is cut for safe exits",
    "Operation for safe emergency exit",
    "For fire exits",
    "Fast release in an emergency",
    "Fail-safe release for emergencies",
    "Emergency door release",
    "Emergency releases for doors",
    "Safe releases",
    "Exit button for emergency use",
    "Glass doors, fire-rated",
    "Opens automatically during a fire",
    "Opens in case of fire",
    "Unlocks when the fire alarm goes off",
    "It releases when power is cut by the controller, exit button or fire alarm",
    "The door can open in an emergency",
    "In a fire the door unlocks",
    "Suitable for escape routes",
    "এটি ফেইল-সেফ, বিদ্যুৎ গেলে দরজা খুলে যায়।",
    "ফেইলসেইফ লক",
    "ফেইল সেইফ লক",
    "ফেল-সেইফ লক",
    "ফেইল\u200cসেফ লক",
    "কাঠ, ধাতু ও ফায়ার ডোরে ব্যবহার করা যায়।",
    "ফায়ার দরজায় ব্যবহার করা যায়।",
    "অগ্নিরোধী দরজার লক",
    "অগ্নিরোধী ম্যাগলক",
    "অগ্নিরোধী ডোর লক",
    "ডোর লক, অগ্নিরোধী",
    "আউটডোর দরজা, অগ্নিরোধী",
    "মেইনডোর, অগ্নিরোধী",
    "মেইনডোর ও ইনডোর ক্যামেরা, অগ্নিরোধী",
    "জরুরি বহির্গমনের জন্য",
    "ইমারজেন্সি এক্সিট",
    "ইমার্জেন্সি এক্সিট",
    "জরুরি অবস্থায় দরজা খুলে যায়।",
    "আগুন লাগলে দরজা খুলে যায়",
    "অগ্নিকাণ্ডের সময় খুলে যায়",
    "বিপদে নিরাপদে বের হওয়া যায়",
  ])("finds a promise in %s", (text) => {
    expect(safetyWordings(text)).not.toEqual([]);
    expect(safetyWordings(text.normalize("NFD"))).not.toEqual([]);
  });

  it.each([
    "The lock opens when the power is cut.",
    "Releases on power loss",
    "Holds the door shut while powered",
    "বিদ্যুৎ গেলে লক খুলে যায়।",
    "Press the exit button to release the door",
    "Fire rating: CPR Eca",
    "LSZH jacket for buildings with fire-safety rules",
    "Flame-retardant ABS panel",
    "Fire-resistant CCTV cable",
    "Fire rated cable",
    "Fire-resistant cable for door access systems",
    "Fireproof document cabinet",
    "Fireproof cabinet with a digital lock",
    "Emergency exit sign light",
    "Emergency release break-glass button",
    "Emergency release push button",
    "Emergency release switch",
    "Emergency release sign",
    "Emergency release light",
    "Fire safe with a digital lock",
    "অগ্নি নিরাপত্তা নিয়ম",
    "Fire exit sign",
    "Open the app and press the emergency button",
    "OpenWrt router for emergency backup internet",
    "SOS button for emergencies",
    "Sensors for fire, smoke and door open alerts",
    "Hardware firewall with VPN",
    "Alarm input for a fire alarm panel",
    "Keeps the router on in power cuts and emergencies",
    "lock_fail_mode: fail_safe",
    "আগুন প্রতিরোধী ক্যাবল",
    "আউটডোর ক্যাবল, অগ্নিরোধী আবরণ",
    "ইনডোর ক্যাবল, অগ্নিরোধী আবরণ",
    "আউটডোর/ইনডোর ক্যাবল, অগ্নিরোধী আবরণ",
    "দরজার সেন্সর।ইনডোর ক্যাবল, অগ্নিরোধী আবরণ",
    "অগ্নি নিরাপত্তা, আউটডোর সাইরেন",
    "অগ্নি নিরাপত্তা লকার",
    "অগ্নিরোধী ব্লক",
    "অগ্নিরোধী আবরণ, 1 লক্ষ বার ব্যবহারযোগ্য",
    "ফায়ার অ্যালার্ম প্যানেল",
    "ইমারজেন্সি এক্সিট সাইন",
    "ইমারজেন্সি বাটন চাপলে কল যায়",
    "বসানোর জায়গাও জরুরি: ক্যামেরা আলোর দিকে তাক করবেন না।",
    "USB ড্রাইভ নিরাপদে বের করে নিন",
  ])("finds none in %s", (text) => {
    expect(safetyWordings(text)).toEqual([]);
  });

  it("names every promise once, as it is written", () => {
    expect(safetyWordings("Fail-safe lock for fire doors. A Fail-safe lock.")).toEqual([
      "Fail-safe",
      "fire doors",
    ]);
    expect(safetyWordings("Glass doors, fail-safe and fire-rated")).toEqual([
      "fail-safe",
      "fire-rated",
    ]);
    expect(safetyWordings("জরুরি অবস্থায় আউটডোর দরজা খুলে যায়")).toEqual([
      "জরুরি অবস্থায় আউটডোর দরজা খুলে যা".normalize("NFC"),
    ]);
  });
});

describe("powerCutWordings", () => {
  it.each([
    "The lock opens when the power is cut",
    "Behaviour: Releases on power loss",
    "Holds the door while powered, releases on power cut.",
    "Door is unlocked during a power cut unless a backup supply is fitted",
    "When the power goes off the lock opens",
    "Unlocks during load-shedding",
    "Stays locked in a power cut",
    "Magnetic locks release when power fails",
    "Needs constant power to stay locked",
    "When the power is cut, the lock will open",
    "The lock will open when the power is cut",
    "Lock opens without power",
    "The door stays locked when the power is cut",
    "বিদ্যুৎ গেলে দরজা খুলে যায়।",
    "বিদ্যুৎ থাকলে দরজা আটকে রাখে, বিদ্যুৎ কাটলে খুলে যায়।",
    "বিদ্যুৎ চলে গেলে লক হয়েই থাকে",
    "লোডশেডিংয়ে লক খুলে যায়",
    "লোডশেডিং হলে খুলে যায়",
    "লোডশেডিংয়ের সময় খুলে যায়",
    "বিদ্যুত চলে গেলে লক খুলে যায়।",
    "বিদ্যুৎ চলে গেলেও দরজা লক হয়েই থাকে।",
  ])("finds the claim in %s", (text) => {
    expect(powerCutWordings(text)).not.toEqual([]);
    expect(safetyWordings(text)).toEqual([]);
  });

  it.each([
    "Holds the door shut while powered",
    "Ask our team what this lock does when the power is cut",
    "Decide first whether the door should open or stay locked when the power is cut",
    "decide in advance whether the door opens or stays locked when the power is cut",
    "Ask us whether the lock will open when the power is cut",
    "When the power is cut, some locks open and others stay locked.",
    "Keeps a router running during a power cut",
    "Battery backup during power cuts",
    "Press the button to release the door",
    "বিদ্যুৎ থাকলে দরজা আটকে রাখে।",
    "বিদ্যুৎ চলে গেলে দরজা খুলে যাবে, নাকি লক হয়েই থাকবে, তা আগে ঠিক করুন",
    "বিদ্যুৎ চলে গেলে কোনো লক খুলে যায়, আবার কোনোটি লক হয়েই থাকে।",
    "বিদ্যুৎ গেলেও রাউটার চালু থাকে",
    "বিদ্যুৎ চলে গেলে এই লক কী করে, তা আমাদের টিমের কাছে জেনে নিন।",
  ])("finds none in %s", (text) => {
    expect(powerCutWordings(text)).toEqual([]);
  });
});

describe("text with a safety promise does not enter the repo, and the message says what to do", () => {
  const short_description = "A magnetic lock for fire doors.";
  const problem = `short_description says "fire doors". Take out the words about fire doors, emergency exits or fail-safe. Say what the lock does in a power cut only if the maker states it (#1874)`;

  it("in a shop's own copy", () => {
    const row = {
      erp_id: "7",
      name: "",
      short_description,
      key_specs: "",
      features: "",
      approved: "2026-12-13",
    };
    expect(() => loadOwnCopy([row], new Set([7]))).toThrow(`copy.csv line 2: ${problem}`);
  });

  it("in a draft", () => {
    expect(draftRowProblems({ short_description }, new Set([7]))).toContain(problem);
  });

  it("in a research batch", () => {
    expect(researchProblems({ ...research({ id: 7 }), short_description }, [])).toEqual([problem]);
    const row = { ...research({ id: 7 }), key_specs: { Mode: "Fail-safe" } };
    expect(researchProblems(row, []).join()).toContain('key_specs "Mode" says "Fail-safe". Take');
    // Two honest features side by side are not one promise.
    const features = ["Exit button", "Emergency light", "Opens the gate", "Fire alarm input"];
    expect(researchProblems({ ...research({ id: 7 }), features }, [])).toEqual([]);
  });
});

/** Every client's import folder, never named here (packages/clients no-client-names test). */
const importDirs = readdirSync(join(repoRoot, "clients"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(repoRoot, "clients", d.name, "import"))
  .filter((d) => existsSync(join(d, "import.json")));

/** Staff notes on where a value came from: never shown in the shop. */
const INTERNAL_COLUMNS = new Set(["reason", "reasons", "source", "note", "pattern"]);

it("finds the clients' product texts", () => {
  expect(importDirs.length).toBeGreaterThan(1);
});

describe.each(importDirs.map((d) => [d.slice(repoRoot.length), d]))("%s", (_label, dir) => {
  it("no sheet has a safety promise", () => {
    const bad = readdirSync(dir)
      .filter((f) => f.endsWith(".csv"))
      .flatMap((f) =>
        parseCsv(readFileSync(join(dir, f), "utf8")).flatMap((row) =>
          Object.entries(row)
            .filter(
              ([column, text]) => !INTERNAL_COLUMNS.has(column) && safetyWordings(text).length,
            )
            .map(([column, text]) => `${f} ERP ${row.erp_id} ${column}: ${text}`),
        ),
      );
    expect(bad).toEqual([]);
  });

  it("the researched catalogue has no safety promise", () => {
    const { research: file } = JSON.parse(readFileSync(join(dir, "import.json"), "utf8")) as {
      research?: string;
    };
    if (!file) return;
    const rows = JSON.parse(readFileSync(join(repoRoot, file), "utf8")) as Record<
      string,
      unknown
    >[];
    expect(rows.length).toBeGreaterThan(0);
    const bad = rows.flatMap((r) =>
      researchProblems(r, [])
        .filter((p) => p.includes("#1874"))
        .map((p) => `#${r.id} ${p}`),
    );
    expect(bad).toEqual([]);
  });
});
