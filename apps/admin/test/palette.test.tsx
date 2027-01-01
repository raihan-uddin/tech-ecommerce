// @vitest-environment jsdom
import "./dom-setup.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@technova/ui";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Overview } from "../src/lib/products-list.ts";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

// Each product search waits until the test answers it, in any order.
const pending = new Map<string, (o: Overview) => void>();
vi.mock("../src/lib/admin-fetch.ts", () => ({
  adminFetch: (path: string) =>
    new Promise<Overview>((resolve) => {
      const q = new URL(path, "http://x").searchParams.get("q") ?? "";
      pending.set(q, resolve);
    }),
}));

const { CommandPalette } = await import("../src/components/command-palette.tsx");

function overview(...titles: string[]): Overview {
  return {
    products: titles.map((title, i) => ({
      id: `p${i}-${title}`,
      title,
      status: "published",
      thumbnail: null,
      skus: [`SKU-${i}`],
      brand_id: null,
      content_status: "unique",
      no_price: false,
    })),
    count: titles.length,
    counts: {},
    stock: false,
  };
}

describe("CommandPalette product search", () => {
  it("shows the answer to what is typed now, even when an older answer comes late", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider regionLabel="Notifications" closeLabel="Dismiss">
          <CommandPalette entries={[]} canSearchProducts />
        </ToastProvider>
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Search products or pages/ }));
    const box = screen.getByRole("combobox", { name: "Search pages and products" });

    await userEvent.type(box, "dom");
    await waitFor(() => expect(pending.has("dom")).toBe(true));
    await userEvent.type(box, "e");
    await waitFor(() => expect(pending.has("dome")).toBe(true));

    await act(async () => pending.get("dome")!(overview("Dome camera 4MP")));
    const texts = () => screen.queryAllByRole("option").map((o) => o.textContent);
    await waitFor(() => expect(texts()).toEqual(["Dome camera 4MPSKU SKU-0"]));
    // The answer for "dom" arrives after the one for "dome": it is not shown.
    await act(async () => pending.get("dom")!(overview("Old answer")));
    expect(texts()).toEqual(["Dome camera 4MPSKU SKU-0"]);
  });
});
