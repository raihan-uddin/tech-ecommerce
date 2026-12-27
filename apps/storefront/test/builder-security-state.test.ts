import { describe, expect, it } from "vitest";
import { asksDoor, editHref, requestedSummary } from "../src/lib/builder/account-view.ts";
import { bandInstallation } from "../src/lib/builder/cart-package.ts";
import { parseLockContact } from "../src/lib/builder/lock-contact.ts";
import {
  decodeSecurity,
  encodeSecurity,
  parseSecurity,
  securityRequest,
  type SecurityState,
} from "../src/lib/builder/security-state.ts";
import { encodeLink, encodeState, DEFAULT_STATE } from "../src/lib/builder/state.ts";

// The Security builder's state in the browser (issue 609): the fire and escape door question is
// never kept in a link and never answered for the customer.

const DOORS: SecurityState = {
  answers: { purpose: "access", place: "office", doors: [{ type: "metal", count: 2 }] },
  picks: { terminal: { variant_id: "variant_t1" } },
  step: 3,
};
const held = (link: string): unknown =>
  JSON.parse(
    Buffer.from(new URL(link, "https://x.test").searchParams.get("p")!, "base64url").toString(),
  );

describe("the fire and escape door question", () => {
  it("not answered: there is no request, so nothing is priced, quoted or added", () => {
    expect(securityRequest(DOORS, undefined)).toBeNull();
  });

  it("the customer's answer is sent as given", () => {
    for (const answer of [true, false]) {
      expect(securityRequest(DOORS, answer)).toEqual({
        answers: { ...DOORS.answers, escape_door: answer },
        picks: DOORS.picks,
      });
    }
  });

  it("an attendance package has no doors and no question", () => {
    const answers = { purpose: "attendance", place: "shop" } as const;
    expect(securityRequest({ answers, picks: {} }, undefined)).toEqual({ answers });
  });

  it("an answer in a link is dropped, so opening it asks again", () => {
    const link = encodeLink({
      builder: "security",
      answers: { ...DOORS.answers, escape_door: false },
    });
    expect(decodeSecurity(link)!.answers).toEqual(DOORS.answers);
  });
});

describe("the link's state", () => {
  it("comes back as it was sent, and says which builder it is for", () => {
    expect(decodeSecurity(encodeSecurity(DOORS))).toEqual(DOORS);
    expect(decodeSecurity(encodeState(DEFAULT_STATE))).toBeNull();
    expect(decodeSecurity("not a state")).toBeNull();
    expect(decodeSecurity(null)).toBeNull();
  });

  it("unknown doors, too many doors, a bad terminal and a bad step are left out", () => {
    const odd = parseSecurity({
      answers: {
        purpose: "access",
        place: "moon",
        doors: [
          { type: "vault", count: 1 },
          { type: "glass", count: 1.5 },
          { type: "wooden", count: 1 },
        ],
        installation: { choice: "magic" },
      },
      picks: { terminal: { variant_id: "../x" } },
      step: 99,
      replace: "nope",
    });
    expect(odd).toEqual({
      answers: { purpose: "access", place: "office", doors: [{ type: "wooden", count: 1 }] },
      picks: {},
      step: 1,
    });
    const many = parseSecurity({ answers: { doors: [{ type: "glass", count: 17 }] } });
    expect(many.answers).toMatchObject({ doors: [] });
  });
});

describe("a saved package opens in its own builder", () => {
  it("security on Review without an answer, CCTV as before", () => {
    const security = editHref({ builder: "security", request: DOORS, ask_escape_door: true });
    expect(security).toMatch(/^\/package-builder\/security\?p=/);
    expect(held(security)).toEqual({ builder: "security", ...DOORS, step: 5 });
    const cctv = editHref({ request: { answers: DEFAULT_STATE.answers } });
    expect(cctv).toMatch(/^\/package-builder\/cctv\?p=/);
    expect(held(cctv)).toMatchObject({ step: 7, picks: {} });
  });

  it("only a package with doors asks first", () => {
    expect(asksDoor({ builder: "security", request: DOORS, ask_escape_door: true })).toBe(true);
    const attendance = { answers: { purpose: "attendance", place: "shop" } } as const;
    expect(asksDoor({ builder: "security", request: attendance })).toBe(false);
    expect(asksDoor({ request: { answers: DEFAULT_STATE.answers } })).toBe(false);
  });
});

it("a requested lock is named without an amount", () => {
  const lock = { variant_id: "v1", title: "Magnetic lock", quantity: 2 };
  expect(requestedSummary([lock])).toBe("2 × Magnetic lock");
});

it("the cart shows the per-door installation only for the same mode and the same parts", () => {
  const result = { installation: { mode: "per_door", amount: 3000 }, totals: { items: 9000 } };
  expect(bandInstallation({ install: "per_door", total: 9000 }, result)).toBe(3000);
  expect(bandInstallation({ install: "per_door", total: 8000 }, result)).toBeNull();
  expect(bandInstallation({ install: "band", total: 9000 }, result)).toBeNull();
});

describe("who to call about a lock that is out of stock", () => {
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  it("a name and an 01 mobile, normalised", () => {
    expect(parseLockContact(form({ name: " Test ", phone: "+8801700000000" }), "bn")).toEqual({
      ok: true,
      contact: { name: "Test", phone: "01700000000", locale: "bn" },
    });
  });
  it("each missing or wrong field is said", () => {
    expect(parseLockContact(form({}), "en")).toEqual({
      ok: false,
      errors: { name: "required", phone: "required" },
    });
    expect(parseLockContact(form({ name: "Test", phone: "12345" }), "en")).toEqual({
      ok: false,
      errors: { phone: "phone" },
    });
  });
});
