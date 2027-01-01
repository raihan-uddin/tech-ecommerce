// @vitest-environment jsdom
import "./dom-setup.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProductContext, type Rights } from "../src/components/product/context.ts";
import { SaleCards } from "../src/components/product/sale-card.tsx";
import { priceRights } from "../src/lib/price.ts";
import type { Product } from "../src/lib/product.ts";

// Review of #2412, in the page: the Sale card against a fake `/api/admin/variants/:id/sale`.
const sale = (amount: number, updated: string, paid = 5000) => ({
  sale: {
    variant_id: "variant_1",
    paid_amount: paid,
    call_for_price: false,
    sales: [
      {
        price_list_id: "plist_1",
        updated_at: updated,
        state: "current",
        starts_at: "2027-01-10T04:00:00.000Z",
        ends_at: "2099-01-12T12:00:00.000Z",
        amount,
        percent: null,
        flash: null,
      },
    ],
    other_sales: [],
    margin: { cost_amount: 1000, min_margin_pct: 10, lowest_allowed_amount: 1112 },
  },
});
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mount() {
  const rights: Rights = {
    text: true,
    edit: true,
    price: priceRights(["prices.view", "prices.edit", "cost.view"]),
    stockView: false,
    stockEdit: false,
    audit: false,
    noindex: false,
  };
  const product = { id: "prod_1", variants: [{ id: "variant_1", title: "One", sku: "S1" }] };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ProductContext.Provider
        value={{
          product: product as unknown as Product,
          rights,
          save: async () => {},
          send: async () => undefined as never,
          reload: async () => {},
          refresh: async () => {},
          markDirty: () => {},
        }}
      >
        <SaleCards />
      </ProductContext.Provider>
    </QueryClientProvider>,
  );
  return qc;
}

afterEach(() => vi.unstubAllGlobals());

describe("Sale card (review of PR 2412)", () => {
  it("D: a failed Load again keeps what was typed and the changed-meanwhile alert", async () => {
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          return json(409, { type: "not_allowed", code: "sale_changed", message: "x" });
        }
        reads += 1;
        return reads === 1 ? json(200, sale(4500, "t1")) : json(500, {});
      }),
    );
    mount();
    const price = await screen.findByLabelText("Sale price (whole taka)");
    await userEvent.clear(price);
    await userEvent.type(price, "4300");
    await userEvent.click(screen.getByRole("button", { name: "Save sale" }));
    await screen.findByText(/The sale changed while you were editing/);
    await userEvent.click(screen.getByRole("button", { name: "Load again" }));
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByLabelText("Sale price (whole taka)")).toHaveValue("4300");
    expect(screen.getByText(/The sale changed while you were editing/)).toBeInTheDocument();
  });

  it("A: a read under unsaved input keeps the sale it was made from", async () => {
    const bodies: { expected?: unknown }[] = [];
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          bodies.push(JSON.parse(String(init.body)));
          return json(409, { type: "not_allowed", code: "sale_changed", message: "x" });
        }
        reads += 1;
        return json(200, reads === 1 ? sale(4500, "t1") : sale(4400, "t2"));
      }),
    );
    const qc = mount();
    const price = await screen.findByLabelText("Sale price (whole taka)");
    await userEvent.clear(price);
    await userEvent.type(price, "4300");
    // A cash save reads the sale again: someone else has changed it meanwhile.
    await qc.invalidateQueries({ queryKey: ["variant-sale", "variant_1"] });
    await screen.findByText(/The sale changed while you were editing/);
    expect(screen.getByLabelText("Sale price (whole taka)")).toHaveValue("4300");
    await userEvent.click(screen.getByRole("button", { name: "Save sale" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.expected).toEqual({ price_list_id: "plist_1", updated_at: "t1" });
  });

  it("1: after the cash price changed, the ৳ field shows what Save sends", async () => {
    const bodies: { sale_amount?: number }[] = [];
    let paid = 18_500;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          bodies.push(JSON.parse(String(init.body)));
          return json(200, sale(16_000, "t2", paid));
        }
        return json(200, sale(17_000, "t1", paid));
      }),
    );
    const qc = mount();
    await screen.findByLabelText("Sale price (whole taka)");
    await userEvent.click(screen.getByText("% off", { exact: true }));
    const pct = screen.getByLabelText("Percent off (1–90)");
    await userEvent.clear(pct);
    await userEvent.type(pct, "20");
    await userEvent.click(screen.getByText("Price (৳)", { exact: true }));
    expect(screen.getByLabelText("Sale price (whole taka)")).toHaveValue("14800");
    // A cash price of ৳20,000 is saved on the price tiles; they read the sale again.
    paid = 20_000;
    await qc.invalidateQueries({ queryKey: ["variant-sale", "variant_1"] });
    await waitFor(() =>
      expect(screen.getByLabelText("Sale price (whole taka)")).toHaveValue("16000"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save sale" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.sale_amount).toBe(16_000);
  });

  it("2: a slow read begun before a save does not put the old price back", async () => {
    let slow: ((r: Response) => void) | null = null;
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") return json(200, sale(4300, "t2"));
        reads += 1;
        if (reads === 2) return new Promise<Response>((r) => (slow = r));
        return json(200, sale(4500, "t1"));
      }),
    );
    const qc = mount();
    const price = await screen.findByLabelText("Sale price (whole taka)");
    void qc.invalidateQueries({ queryKey: ["variant-sale", "variant_1"] });
    await waitFor(() => expect(reads).toBe(2));
    await userEvent.clear(price);
    await userEvent.type(price, "4300");
    await userEvent.click(screen.getByRole("button", { name: "Save sale" }));
    await screen.findByText(/৳4,300 now/);
    slow!(json(200, sale(4500, "t1")));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText(/৳4,300 now/)).toBeInTheDocument();
    expect(screen.queryByText(/৳4,500 now/)).toBeNull();
  });

  it("3: a 400 reads the sale again and keeps what was typed", async () => {
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") return json(400, { type: "invalid_data", message: "lower" });
        reads += 1;
        // The cash price was cut elsewhere to ৳4,200.
        return json(200, reads === 1 ? sale(4500, "t1") : sale(4500, "t1", 4200));
      }),
    );
    mount();
    const price = await screen.findByLabelText("Sale price (whole taka)");
    await userEvent.clear(price);
    await userEvent.type(price, "4300");
    await userEvent.click(screen.getByRole("button", { name: "Save sale" }));
    await screen.findByText(/Normal price ৳4,200/);
    expect(screen.getByLabelText("Sale price (whole taka)")).toHaveValue("4300");
  });

  it("names the normal price, also while a campaign sells for less", async () => {
    const answer = sale(0, "t1").sale;
    const [own] = answer.sales;
    const eid = { ...own, price_list_id: "plist_2", title: "Eid sale", amount: 4700 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { sale: { ...answer, sales: [], other_sales: [eid] } })),
    );
    mount();
    expect(await screen.findByText(/Normal price ৳5,000/)).toBeInTheDocument();
    expect(screen.getByText(/Eid sale/)).toBeInTheDocument();
    expect(screen.queryByText(/Customers pay ৳5,000/)).toBeNull();
  });

  it("no minimum margin: a price below cost is named as that, without a percentage", async () => {
    const answer = sale(900, "t1").sale;
    const margin = { cost_amount: 1000, min_margin_pct: 0, lowest_allowed_amount: 1000 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { sale: { ...answer, margin } })),
    );
    mount();
    expect(
      await screen.findByText(/Below the cost price. The lowest price without a loss is ৳1,000\./),
    ).toBeInTheDocument();
  });

  // Issue 2437: the status line names what customers pay, also when a campaign is cheaper.
  const withCampaign = async (amount: number, over: object = {}, paid = 5000) => {
    const answer = sale(4500, "t1", paid).sale;
    const own = { ...answer.sales[0], ...over };
    const eid = { ...answer.sales[0], price_list_id: "plist_2", title: "Eid sale", amount };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { sale: { ...answer, sales: [own], other_sales: [eid] } })),
    );
    mount();
    await screen.findByText(/Also in “Eid sale”/);
  };

  it("a cheaper campaign: the status line names its price, and the sale's own", async () => {
    await withCampaign(4200);
    expect(
      screen.getByText(
        /^৳4,200 now, was ৳5,000 until .* A campaign is cheaper than this sale \(৳4,500\)\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/৳4,500 now/)).toBeNull();
  });

  it("a campaign that is not cheaper changes nothing", async () => {
    await withCampaign(4700);
    expect(screen.getByText(/^৳4,500 now, was ৳5,000 until /)).toBeInTheDocument();
    expect(screen.queryByText(/A campaign is cheaper/)).toBeNull();
  });

  it("the sale itself is sold out or too high: customers pay the campaign's price", async () => {
    await withCampaign(4200, { flash: { quantity: 3, sold_out: true } });
    expect(screen.getByText(/is sold out: customers pay ৳4,200\./)).toBeInTheDocument();
  });

  it("the sale is not below the price now: the campaign's price is named", async () => {
    await withCampaign(4200, {}, 4400);
    expect(
      screen.getByText(/not below the price now \(৳4,400\)\. A campaign gives ৳4,200\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/so customers pay/)).toBeNull();
  });

  it("no Flash deal badge beside the campaign's price, only beside the sale's own", async () => {
    const flash = { quantity: 3, sold_out: false };
    await withCampaign(4200, { flash });
    expect(screen.queryByText(/^Flash deal/)).toBeNull();
    cleanup();
    await withCampaign(4700, { flash });
    expect(screen.getByText(/^Flash deal/)).toBeInTheDocument();
  });
});
