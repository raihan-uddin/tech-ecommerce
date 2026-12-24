// #1874: no product text promises fire doors, a safe exit, or says fail-safe / fail-secure.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadOwnCopy } from "../src/copy.ts";
import { draftRowProblems } from "../src/copy-drafts.ts";
import { parseCsv } from "../src/csv.ts";
import { researchProblems } from "../src/research.ts";
import { safetyWordings } from "../src/safety-wording.ts";
import { research } from "./fixtures.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

describe("safetyWordings", () => {
  it.each([
    "Behaviour: Fail-safe, releases when power is removed",
    "Electromagnetic lock (fail secure)",
    "A failsafe lock",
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
