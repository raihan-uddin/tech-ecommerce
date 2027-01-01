// @vitest-environment jsdom
import "./dom-setup.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProductContext, type Rights } from "../src/components/product/context.ts";
import { SaleCards } from "../src/components/product/sale-card.tsx";
import { priceRights } from "../src/lib/price.ts";
import type { Product } from "../src/lib/product.ts";

// Review of #2412, in the page: the Sale card against a fake `/api/admin/variants/:id/sale`.
const sale = (amount: number, updated: string) => ({
  sale: {
    variant_id: "variant_1",
    paid_amount: 5000,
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
});
