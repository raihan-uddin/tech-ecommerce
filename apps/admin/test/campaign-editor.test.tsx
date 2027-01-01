// @vitest-environment jsdom
import "./dom-setup.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@technova/ui";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/lib/api-state.ts";
import { promotionRights } from "../src/lib/promotions.ts";

// A fake API for one campaign (issue 2391 review): every write, and a failed fill's undo,
// moves `updated_at`, as Medusa's does.
type List = {
  id: string;
  title: string;
  description: string;
  type: string;
  status: string;
  starts_at: string | null;
  ends_at: string | null;
  updated_at: string;
  created_at?: string;
  metadata: Record<string, unknown>;
};
let list: List;
let flash: {
  enabled: boolean;
  showing: boolean;
  products: { id: string; title: string; quantity: number | null }[];
};
let calls: { method: string; path: string; body: Record<string, unknown> }[];
/** Runs once at the next failed fill: someone else's change during the save. */
let meanwhile: (() => void) | null = null;
const flags = {
  failFill: false,
  fillWarn: false,
  flashWarn: false,
  failOn: false,
  loseAnswer: false,
  /** The create is made, its answer lost (issue 2429). */
  loseCreate: false,
  /** No answer, and the create lands only when `land()` is called (issue 2429). */
  lateCreate: false,
  /** Switching on is saved, its answer lost (issue 2429). */
  loseOn: false,
  /** Switching on is refused for the minimum margin, without a reason (issue 2435). */
  marginOn: false,
  /** The next write to the list gets no answer, and is not saved (yet). */
  noAnswer: false,
  /** The next write of this kind is refused: another save runs (409), or the role may not (403). */
  refuse: null as { step: "list" | "fill"; status: number } | null,
  /** The prices are saved, their answer lost. */
  loseFill: false,
  /** The next write's answer has no version: the server could not read it. */
  dropVersion: false,
  /** No version in the answers: a role without cost.view, or an older server. */
  noVersion: false,
};
/** The prices in the list: part of its version, in no field the page reads. */
let prices = "at 5";
/** As the server's (issue 2429): of what staff edit and the prices, not of `updated_at`. */
const version = () =>
  `${JSON.stringify([{ ...list, updated_at: null }, flash]).replaceAll(".", "_")}.${prices}`;
/** Runs once just before the write with this number (from 1) gets to the server. */
let before: { write: number; change: () => void } | null = null;
let v = 0;
/** Other price lists in the shop: a colleague's, for example. */
let others: List[] = [];
/** A create that has not landed yet. */
let late: Record<string, unknown> | null = null;
const bump = () => {
  list.updated_at = `v${++v}`;
};

async function fakeFetch(path: string, init?: { method?: string; body?: unknown }) {
  const { expected_version: expected, ...body } = (init?.body ?? {}) as Record<string, unknown>;
  const one = path.startsWith(`/admin/price-lists/${list.id}`);
  const write = init?.method === "POST" && path.startsWith("/admin/price-lists");
  if (write && before?.write === calls.length + 1) {
    before.change();
    before = null;
  }
  if (write && one) versions.push(expected);
  if (write && one && flags.noAnswer) {
    flags.noAnswer = false;
    throw new ApiError(503);
  }
  if (expected !== undefined && expected !== version()) {
    throw new ApiError(409, null, "price_list_changed");
  }
  if (write && one && flags.refuse?.step === (path.endsWith("/campaign") ? "fill" : "list")) {
    const { status } = flags.refuse;
    flags.refuse = null;
    meanwhile?.();
    meanwhile = null;
    throw new ApiError(status);
  }
  const answer = await answerOf(path, { method: init?.method ?? "GET", body });
  const read = !write && path === `/admin/price-lists/${list.id}`;
  const versioned = !flags.noVersion && one && (read || expected !== undefined);
  if (write && one && flags.dropVersion) {
    flags.dropVersion = false;
    return answer;
  }
  return versioned ? { ...answer, version: version() } : answer;
}
/** The version each write to the list was sent with. */
let versions: unknown[] = [];

async function answerOf(
  path: string,
  { method, body }: { method: string; body: Record<string, unknown> },
): Promise<object> {
  const clean = path.split("?")[0]!;
  if (method === "POST" && clean.startsWith("/admin/price-lists")) {
    calls.push({ method, path: clean, body });
  }
  if (clean === "/admin/brands") return { brands: [{ id: "b1", name: "Acme" }] };
  if (clean === "/admin/product-categories") return { product_categories: [] };
  if (clean === "/admin/price-campaigns/preview") {
    return {
      campaign: {
        products: 1,
        variants: 1,
        lines: [],
        lines_cut: false,
        skipped: {
          call_for_price: 0,
          no_price: 0,
          too_big: 0,
          sold_out: 0,
          below_margin: flags.marginOn ? 1 : 0,
        },
      },
    };
  }
  if (clean === "/admin/price-lists" && method === "GET") {
    const q = new URLSearchParams(path.split("?")[1]).get("q") ?? "";
    return { price_lists: structuredClone([...others, list].filter((l) => l.title.includes(q))) };
  }
  if (clean === "/admin/price-lists" && method === "POST" && flags.lateCreate) {
    flags.lateCreate = false;
    late = body;
    throw new ApiError(503);
  }
  if (clean === "/admin/price-lists" && method === "POST") {
    list = {
      ...list,
      id: "plist_01JG3Z8Q4W5E6R7T8Y9W0V0999",
      title: body.title as string,
      description: body.description as string,
      status: body.status as string,
      starts_at: (body.starts_at as string | null) ?? null,
      ends_at: (body.ends_at as string | null) ?? null,
      metadata: (body.metadata as Record<string, unknown>) ?? {},
      created_at: new Date().toISOString(),
    };
    bump();
    if (flags.loseCreate) {
      flags.loseCreate = false;
      throw new ApiError(503);
    }
    return { price_list: structuredClone(list) };
  }
  if (clean === `/admin/price-lists/${list.id}/campaign`) {
    if (flags.failFill) {
      meanwhile?.();
      meanwhile = null;
      bump();
      throw new ApiError(500);
    }
    bump();
    list.metadata = {
      ...list.metadata,
      price_campaign: {
        ...(body.campaign as object),
        include_below_margin: !!body.below_margin_reason,
      },
    };
    prices = `at ${(body.campaign as { value: number }).value}`;
    if (flags.loseFill) {
      flags.loseFill = false;
      throw new ApiError(504);
    }
    return flags.fillWarn ? { warning: "x" } : {};
  }
  if (clean === `/admin/price-lists/${list.id}/flash-deal`) {
    if (method === "POST") {
      bump();
      flash.enabled = body.flash_deal as boolean;
      list.metadata = { ...list.metadata, flash_deal: flash.enabled };
      return { flash_deal: flash, ...(flags.flashWarn ? { warning: "x" } : {}) };
    }
    return { flash_deal: structuredClone(flash) };
  }
  if (clean === `/admin/price-lists/${list.id}`) {
    if (method === "POST") {
      if (flags.failOn && body.status === "active") throw new ApiError(500);
      if (flags.marginOn && body.status === "active" && !body.below_margin_reason) {
        throw new ApiError(409, null, "below_margin");
      }
      Object.assign(list, body);
      bump();
      if (flags.loseOn && body.status === "active") {
        flags.loseOn = false;
        throw new ApiError(503);
      }
      if (flags.loseAnswer) {
        flags.loseAnswer = false;
        meanwhile?.();
        meanwhile = null;
        throw new ApiError(503);
      }
    }
    return { price_list: structuredClone(list) };
  }
  throw new ApiError(404);
}

vi.mock("../src/lib/admin-fetch.ts", () => ({
  adminFetch: (path: string, init?: { method?: string; body?: unknown }) => fakeFetch(path, init),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

/** The create that had no answer lands now, as the server would have made it. */
function land() {
  const body = late!;
  late = null;
  list = {
    ...list,
    id: "plist_01JG3Z8Q4W5E6R7T8Y9W0V0999",
    title: body.title as string,
    description: body.description as string,
    status: body.status as string,
    starts_at: null,
    ends_at: null,
    metadata: (body.metadata as Record<string, unknown>) ?? {},
  };
  bump();
}

const { CampaignEditor } = await import("../src/components/promotions/campaign-editor.tsx");

const manager = promotionRights({
  role: "manager",
  permissions: ["prices.view", "prices.edit", "cost.view"],
});

const owner = promotionRights({ role: "owner", permissions: [] });

function open(id: string | null = list.id, rights = manager) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider regionLabel="Notifications" closeLabel="Close">
        <CampaignEditor id={id} rights={rights} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const saveButton = () => screen.getByRole("button", { name: "Save campaign" });
const sleep = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

/** Save when it can be, confirm if asked, then let the steps and the reading again run. */
async function go2() {
  await waitFor(() => expect(saveButton()).toBeEnabled(), { timeout: 3000 });
  fireEvent.click(saveButton());
  const dialog = screen.queryByRole("dialog");
  if (dialog) {
    const confirm = screen.getAllByRole("button", { name: "Save" }).at(-1)!;
    await waitFor(() => expect(confirm).toBeEnabled(), { timeout: 3000 });
    fireEvent.click(confirm);
  }
  await sleep(150);
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } });
const toggle = (label: string) =>
  fireEvent.click(screen.getByRole("switch", { name: new RegExp(`^${label}`) }));
const percent = (value: string) => type("Percent off (1–90)", value);
const alerts = () =>
  screen.queryAllByRole("alert").filter((a) => a.textContent && !a.id.startsWith("__next"));

beforeEach(() => {
  v = 0;
  calls = [];
  meanwhile = null;
  Object.assign(flags, {
    failFill: false,
    fillWarn: false,
    flashWarn: false,
    failOn: false,
    loseAnswer: false,
    loseCreate: false,
    lateCreate: false,
    loseOn: false,
    marginOn: false,
    noVersion: false,
    noAnswer: false,
    refuse: null,
    loseFill: false,
    dropVersion: false,
  });
  prices = "at 5";
  before = null;
  versions = [];
  others = [];
  late = null;
  list = {
    id: "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001",
    title: "Eid sale",
    description: "Eid sale",
    type: "sale",
    status: "active",
    starts_at: null,
    ends_at: "2099-01-01T00:00:00.000Z",
    updated_at: "v0",
    metadata: {
      price_campaign: {
        brand_ids: ["b1"],
        category_ids: [],
        product_ids: [],
        type: "percentage",
        value: 5,
        include_below_margin: false,
      },
    },
  };
  flash = { enabled: false, showing: false, products: [] };
});

async function loaded() {
  open();
  await screen.findByRole("textbox", { name: "Name" });
}

describe("campaign saves after one that stopped part way (issue 2391 review)", () => {
  it("N2: a failed fill of a draft being switched on, then a retry, switches it on", async () => {
    list.status = "draft";
    flags.failFill = true;
    await loaded();
    toggle("Switched on");
    await go2();
    flags.failFill = false;
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect(screen.queryByText(/Someone changed/)).toBeNull();
  });

  it("N3: a pause whose answer is lost: the retry finishes at 10%", async () => {
    await loaded();
    percent("10");
    flags.loseAnswer = true;
    await go2();
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect((list.metadata.price_campaign as { value: number }).value).toBe(10);
    expect(screen.queryByText(/Someone changed/)).toBeNull();
  });

  it("N7: a flash deal switched on by a failed save is switched off again when asked", async () => {
    list.starts_at = "2020-01-01T00:00:00.000Z";
    flash.products = [{ id: "prod_1", title: "Dome", quantity: null }];
    flags.failOn = true;
    await loaded();
    toggle("Show as flash deal");
    percent("10");
    await go2();
    expect(flash.enabled).toBe(true);
    flags.failOn = false;
    toggle("Show as flash deal");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    const off = calls.findIndex(
      (c) => c.path.endsWith("/flash-deal") && c.body.flash_deal === false,
    );
    const on = calls.findLastIndex((c) => c.body.status === "active");
    expect(off).toBeGreaterThan(-1);
    expect(off).toBeLessThan(on);
    expect(flash.enabled).toBe(false);
  });

  it("N8: switched off by a failed save, put back as it was: shows Off, Save stays on", async () => {
    flags.failFill = true;
    await loaded();
    toggle("Switched on");
    percent("10");
    await go2();
    expect(list.status).toBe("draft");
    toggle("Switched on");
    percent("5");
    await waitFor(() => expect(screen.queryByText(/· Running/)).toBeNull());
    expect(screen.getByText(/· Off/)).toBeInTheDocument();
    await waitFor(() => expect(saveButton()).toBeEnabled(), { timeout: 3000 });
  });

  it.each(["fillWarn", "flashWarn"] as const)("N9: the %s warning is shown", async (flag) => {
    flash.enabled = true;
    list.starts_at = "2020-01-01T00:00:00.000Z";
    list.metadata.flash_deal = true;
    flash.products = [{ id: "prod_1", title: "Dome", quantity: 20 }];
    flags[flag] = true;
    await loaded();
    percent("10");
    await go2();
    await screen.findByText(/sold-out check could not run/);
  });

  it("N10: a warning, then a failed last step: both are shown", async () => {
    flags.fillWarn = true;
    flags.failOn = true;
    await loaded();
    percent("10");
    await go2();
    await screen.findByText(/sold-out check could not run/);
    expect(alerts().length).toBeGreaterThan(0);
  });

  it("two good saves in a row", async () => {
    await loaded();
    percent("10");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    percent("12");
    await go2();
    await waitFor(() => expect((list.metadata.price_campaign as { value: number }).value).toBe(12));
    expect(screen.queryByText(/Someone changed/)).toBeNull();
  });

  it("an old tab's rename of a campaign switched off elsewhere is refused, nothing sent", async () => {
    await loaded();
    list.status = "draft";
    bump();
    type("Name", "Eid sale 2");
    await go2();
    await screen.findByText(/Someone changed/);
    expect(calls).toEqual([]);
  });

  it("M2: a change made by someone else during a failed save is not saved over", async () => {
    await loaded();
    percent("10");
    flags.failFill = true;
    meanwhile = () => {
      list.title = "Renamed elsewhere";
      bump();
    };
    await go2();
    await screen.findByText(/Someone changed this campaign/);
    expect(saveButton()).toBeDisabled();
    expect(list.title).toBe("Renamed elsewhere");
  });
});

/** A new campaign: name, the Acme brand, 10% off. */
async function newCampaign() {
  open(null);
  await screen.findByRole("textbox", { name: "Name" });
  type("Name", "New sale");
  await userEvent.click(screen.getByRole("combobox", { name: "Brands" }));
  await userEvent.click(await screen.findByRole("option", { name: /Acme/ }));
  percent("10");
}
const date = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("a new campaign whose first save stops part way goes on as that list's page", () => {
  it("M1a: dates cleared after a failed fill are cleared on the list", async () => {
    await newCampaign();
    date("Starts (Dhaka time)", "2030-01-01T00:00");
    date("Ends (Dhaka time)", "2030-02-01T23:59");
    flags.failFill = true;
    await go2();
    expect(list.starts_at).not.toBeNull();
    flags.failFill = false;
    date("Starts (Dhaka time)", "");
    date("Ends (Dhaka time)", "");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect([list.starts_at, list.ends_at]).toEqual([null, null]);
  });

  it("M1b: a flash deal switched on by a failed first save is switched off when asked", async () => {
    await newCampaign();
    date("Starts (Dhaka time)", "2020-01-01T00:00");
    date("Ends (Dhaka time)", "2099-02-01T23:59");
    toggle("Show as flash deal");
    flags.failOn = true;
    await go2();
    expect(flash.enabled).toBe(true);
    flags.failOn = false;
    toggle("Show as flash deal");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect(flash.enabled).toBe(false);
  });

  it("M1c: switched on though its answer was lost, then switched off: it is off", async () => {
    await newCampaign();
    flags.loseAnswer = true;
    await go2();
    expect(list.status).toBe("active");
    toggle("Switched on");
    await go2();
    await waitFor(() => expect(list.status).toBe("draft"));
  });
});

describe("follow-ups after the re-review (issue 2429)", () => {
  it("1: paused by this save, changed elsewhere meanwhile: says so, and shows it is off", async () => {
    await loaded();
    percent("10");
    flags.failFill = true;
    meanwhile = () => {
      list.title = "Renamed elsewhere";
      bump();
    };
    await go2();
    await screen.findByText(/while your save ran/);
    expect(screen.getByText(/switched off now/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing was saved/)).toBeNull();
    expect(screen.getByText(/· Off/)).toBeInTheDocument();
    expect(screen.queryByText(/· Running/)).toBeNull();
    expect(saveButton()).toBeDisabled();
  });

  it("2: a create without an answer, then a retry: one list, finished", async () => {
    await newCampaign();
    flags.loseCreate = true;
    await go2();
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    const creates = calls.filter((c) => c.path === "/admin/price-lists");
    expect(creates).toHaveLength(1);
  });

  it("2: a colleague's switched-off list of the same name is never taken for this page's", async () => {
    const colleague = {
      ...list,
      id: "plist_01JG3Z8Q4W5E6R7T8Y9W0V0777",
      title: "New sale",
      status: "draft",
      metadata: {},
      created_at: new Date().toISOString(),
    };
    others = [colleague];
    await newCampaign();
    flags.lateCreate = true; // no answer, and nothing made
    await go2();
    late = null; // it never lands
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect(others[0]).toEqual(colleague);
    expect(calls.filter((c) => c.path.startsWith(`/admin/price-lists/${colleague.id}`))).toEqual(
      [],
    );
  });

  it("2: a create that lands after the first look is found when the retry starts", async () => {
    await newCampaign();
    flags.lateCreate = true;
    await go2();
    land();
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect(calls.filter((c) => c.path === "/admin/price-lists")).toHaveLength(1);
    expect((list.metadata.price_campaign as { value: number }).value).toBe(10);
  });

  it("3: after a part-way first save, the address and the title are the list's", async () => {
    window.history.replaceState(null, "", "/promotions/campaigns/new");
    await newCampaign();
    flags.failFill = true;
    await go2();
    await waitFor(() => expect(window.location.pathname).toBe(`/promotions/campaigns/${list.id}`));
    expect(screen.getByRole("heading", { level: 1, name: "New sale" })).toBeInTheDocument();
  });

  it("4: only the last answer lost: the campaign is saved, and the page says so", async () => {
    await loaded();
    percent("10");
    flags.loseOn = true;
    await go2();
    await screen.findByText("Campaign saved");
    expect(list.status).toBe("active");
    expect(alerts().filter((a) => !/Campaign saved/.test(a.textContent ?? ""))).toEqual([]);
  });
});

describe("two people on one campaign: the server's version check (issue 2429)", () => {
  const value = () => (list.metadata.price_campaign as { value: number }).value;
  const theirs = () => {
    prices += ", one by hand"; // prices changed by hand: no field of the form says so
    bump();
  };

  it("every step goes on from the answer before it", async () => {
    list.starts_at = "2020-01-01T00:00:00.000Z";
    flash.products = [{ id: "prod_1", title: "Dome", quantity: null }];
    await loaded();
    percent("10");
    toggle("Show as flash deal");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    // Off, the prices, the flash deal, on again.
    expect(calls).toHaveLength(4);
    expect(new Set(versions).size).toBe(4);
    expect(versions.every((v) => typeof v === "string")).toBe(true);
    expect(value()).toBe(10);
    expect(flash.enabled).toBe(true);
    expect(screen.queryByText(/Someone changed/)).toBeNull();
  });

  it("theirs lands before the first step: nothing is saved, and the form loads again", async () => {
    await loaded();
    percent("10");
    before = { write: 1, change: theirs };
    await go2();
    await screen.findByText(/after you opened it. Nothing was saved/);
    expect(saveButton()).toBeDisabled();
    expect([calls.length, list.status, value()]).toEqual([0, "active", 5]);
    // Only their prices differ: the page still starts again, and can save.
    fireEvent.click(screen.getByRole("button", { name: "Load it again" }));
    await waitFor(() => expect(screen.queryByText(/Someone changed/)).toBeNull());
    percent("10");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect(value()).toBe(10);
  });

  it.each([2, 3])("theirs lands before step %i: the rest is not written over it", async (step) => {
    await loaded();
    percent("10");
    before = { write: step, change: theirs };
    await go2();
    await screen.findByText(/while your save ran.*switched off now/);
    expect(screen.queryByText(/Nothing was saved/)).toBeNull();
    expect(screen.getByText(/· Off/)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    expect([calls.length, list.status, value()]).toEqual([step - 1, "draft", step === 2 ? 5 : 10]);
  });

  it("a retry after a save that stopped part way is this person's own; then theirs is not", async () => {
    await loaded();
    percent("10");
    flags.failFill = true;
    await go2();
    await screen.findByText(/is switched off now: its new prices/);
    await go2(); // stops again at the same step
    expect(screen.queryByText(/Someone changed/)).toBeNull();
    flags.failFill = false;
    before = { write: calls.length + 1, change: theirs };
    await go2();
    // Of the save before, a part is there: "nothing was saved" would not be true.
    await screen.findByText(/Part of it may be saved already, and the campaign is switched off/);
    expect(value()).toBe(5);
  });

  it("the Owner's reason after a refused switch-on goes on from there", async () => {
    list.status = "draft";
    flags.marginOn = true;
    open(list.id, owner);
    await screen.findByRole("textbox", { name: "Name" });
    toggle("Switched on");
    await go2();
    await screen.findByText(
      /Only part of the change was saved, and the campaign is not switched on.*Only the Owner/,
    );
    expect(list.status).toBe("draft");
    fireEvent.click(screen.getByRole("checkbox", { name: /Include the products below/ }));
    type("Reason", "Old stock");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect(versions.every((v) => typeof v === "string")).toBe(true);
    expect(screen.queryByText(/Someone changed/)).toBeNull();
  });

  it("a write without an answer that lands after the list was read again counts as perhaps saved", async () => {
    await loaded();
    type("Name", "Eid sale 2");
    flags.noAnswer = true;
    await go2();
    await screen.findByText(/The campaign could not be saved/);
    expect(list.title).toBe("Eid sale");
    // It lands now, and so does somebody else's change.
    list.title = "Eid sale 2";
    theirs();
    await go2();
    await screen.findByText(/Part of it may be saved already/);
    expect(screen.queryByText(/Nothing was saved/)).toBeNull();
  });

  it("switched off by the one, renamed by the other: the switch-off is kept", async () => {
    await loaded();
    type("Name", "Eid sale 2");
    before = {
      write: 1,
      change: () => {
        list.status = "draft";
        bump();
      },
    };
    await go2();
    await screen.findByText(/Nothing was saved/);
    expect([list.status, list.title]).toEqual(["draft", "Eid sale"]);
  });

  it("without a version it saves as before, and still sees a change of the form's fields", async () => {
    flags.noVersion = true;
    await loaded();
    percent("10");
    await go2();
    await waitFor(() => expect(list.status).toBe("active"));
    expect(versions).toEqual([undefined, undefined, undefined]);
    expect(value()).toBe(10);
    await waitFor(() => expect(saveButton()).toBeDisabled());
    list.status = "draft";
    type("Name", "Eid sale 2");
    await go2();
    await screen.findByText(/Nothing was saved/);
    expect(list.title).toBe("Eid sale");
  });

  it("a flash deal alone: theirs in between is not written over", async () => {
    list.starts_at = "2020-01-01T00:00:00.000Z";
    flash.products = [{ id: "prod_1", title: "Dome", quantity: null }];
    await loaded();
    toggle("Show as flash deal");
    before = { write: 1, change: () => (flash.products[0]!.quantity = 7) };
    await go2();
    await screen.findByText(/Nothing was saved/);
    expect(flash).toMatchObject({ enabled: false, products: [{ quantity: 7 }] });
  });

  describe("after a save that failed", () => {
    const held = async (text: RegExp, kept: number) => {
      await screen.findByText(text);
      expect(saveButton()).toBeDisabled();
      expect(value()).toBe(kept);
      expect(prices).toMatch(/one by hand/);
    };

    it("prices refused while theirs land: the retry does not write over them", async () => {
      await loaded();
      percent("10");
      flags.refuse = { step: "fill", status: 409 };
      meanwhile = theirs;
      await go2();
      await held(/while your save ran.*switched off now/, 5);
    });

    it("the first step refused while theirs land: nothing was saved", async () => {
      await loaded();
      percent("10");
      flags.refuse = { step: "list", status: 409 };
      meanwhile = theirs;
      await go2();
      await held(/Nothing was saved/, 5);
      expect(list.status).toBe("active");
    });

    it("paused, the prices failed, theirs landed: not switched on over them", async () => {
      await loaded();
      percent("10");
      flags.failFill = true;
      meanwhile = theirs;
      await go2();
      await held(/We could not confirm your save.*switched off now/, 5);
      expect(list.status).toBe("draft");
    });

    it("a pause without an answer, and their prices: those are not this page's", async () => {
      await loaded();
      percent("10");
      flags.loseAnswer = true;
      meanwhile = theirs;
      await go2();
      await held(/while your save ran/, 5);
    });

    it("prices saved without an answer, switched off all along: saved", async () => {
      list.status = "draft";
      await loaded();
      percent("10");
      flags.loseFill = true;
      await go2();
      await screen.findByText("Campaign saved");
      expect(value()).toBe(10);
    });

    it("prices saved without an answer, more steps to come: look before going on", async () => {
      await loaded();
      percent("10");
      flags.loseFill = true;
      await go2();
      await screen.findByText(/Your new prices may be saved already, or someone else changed them/);
      expect(saveButton()).toBeDisabled();
    });

    it("a new campaign's first save: theirs is seen too", async () => {
      await newCampaign();
      flags.refuse = { step: "fill", status: 409 };
      meanwhile = theirs;
      await go2();
      await screen.findByText(/while your save ran/);
      expect(saveButton()).toBeDisabled();
      expect(list.metadata.price_campaign).toBeUndefined();
    });

    it("the Owner's reason is asked again", async () => {
      flags.marginOn = true;
      open(list.id, owner);
      await screen.findByRole("textbox", { name: "Name" });
      percent("10");
      fireEvent.click(await screen.findByRole("checkbox", { name: /Include the products below/ }));
      type("Reason", "Old stock");
      flags.refuse = { step: "fill", status: 409 };
      meanwhile = theirs;
      await go2();
      await held(/while your save ran/, 5);
      expect(screen.getByRole("textbox", { name: "Reason" })).toHaveValue("");
    });

    it.each([403, 409, 503])(
      "a refused or lost pause (%i) is said, and it still runs",
      async (s) => {
        await loaded();
        percent("10");
        if (s === 503) flags.noAnswer = true;
        else flags.refuse = { step: "list", status: s };
        await go2();
        await screen.findByText(/The campaign could not be saved/);
        expect(screen.getByText(/· Running/)).toBeInTheDocument();
        await go2();
        await waitFor(() => expect([list.status, value()]).toEqual(["active", 10]));
      },
    );

    it("a pause that landed without an answer: the page says that it is off", async () => {
      await loaded();
      percent("10");
      flags.loseAnswer = true;
      await go2();
      await screen.findByText(/The campaign is switched off now: its new prices/);
      expect(screen.queryByText(/could not be saved\. Nothing/)).toBeNull();
    });

    it.each(["the prices fail", "the prices are refused", "its answer is lost"])(
      "switched off by staff with new prices, and %s: a part was saved",
      async (how) => {
        await loaded();
        toggle("Switched on");
        percent("10");
        if (how === "the prices fail") flags.failFill = true;
        else if (how === "its answer is lost") flags.loseAnswer = true;
        else flags.refuse = { step: "fill", status: 409 };
        await go2();
        await screen.findByText(/Only part of the change was saved/);
        expect(screen.queryByText(/could not be saved/)).toBeNull();
        expect(screen.getByText(/· Off/)).toBeInTheDocument();
        expect([list.status, value()]).toEqual(["draft", 5]);
        flags.failFill = false;
        await go2();
        await screen.findByText("Campaign saved");
        expect([list.status, value()]).toEqual(["draft", 10]);
      },
    );

    it("an answer without a version ends the save there; the retry finishes it", async () => {
      await loaded();
      percent("10");
      flags.dropVersion = true;
      await go2();
      expect(calls).toHaveLength(1);
      await screen.findByText(/The campaign is switched off now: its new prices/);
      await go2();
      await waitFor(() => expect([list.status, value()]).toEqual(["active", 10]));
      expect(versions.every((v) => typeof v === "string")).toBe(true);
    });
  });
});
