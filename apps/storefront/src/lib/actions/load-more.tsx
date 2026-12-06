"use server";

import { formatNumber } from "@technova/ui";
import type { AbstractIntlMessages, Locale } from "next-intl";
import type { ReactNode } from "react";
import { hasLocale } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { ProductGrid } from "../../components/ProductGrid.tsx";
import { routing } from "../../i18n/routing.ts";
import { LIMITS, SORTS, VIEWS, type ListingState } from "../catalog/listing.ts";
import type { LoadMoreRequest } from "../catalog/load-more.ts";
import { listCategory } from "../search.ts";

export interface LoadMoreResult {
  page: number;
  limit: ListingState["limit"];
  total: number;
  showing: string;
  grid: ReactNode;
}

function accepted(input: LoadMoreRequest): input is LoadMoreRequest {
  if (!input || typeof input !== "object") return false;
  if (!hasLocale(routing.locales, input.locale)) return false;
  if (typeof input.handle !== "string" || !/^[a-z0-9-]{1,80}$/.test(input.handle)) return false;
  if (!Array.isArray(input.categoryIds) || input.categoryIds.length === 0) return false;
  if (input.categoryIds.length > 80) return false;
  if (!input.categoryIds.every((id) => typeof id === "string" && id.length > 0 && id.length <= 80))
    return false;
  const { state } = input;
  if (!state || !SORTS.includes(state.sort) || !VIEWS.includes(state.view)) return false;
  if (!LIMITS.includes(state.limit)) return false;
  if (!Number.isInteger(state.page) || state.page < 1 || state.page > 500) return false;
  if (typeof state.inStock !== "boolean") return false;
  if (input.brand !== undefined && !/^[a-z0-9-]{1,80}$/.test(input.brand)) return false;
  return true;
}

/** The next category page, rendered the same way as the listing. Null when the request is refused. */
export async function loadMoreGrid(input: LoadMoreRequest): Promise<LoadMoreResult | null> {
  if (!accepted(input)) return null;
  const locale = input.locale as Locale;
  try {
    const listing = await listCategory({
      handle: input.handle,
      categoryIds: input.categoryIds,
      state: input.state,
      filters: input.filters,
      attrKeys: input.attrKeys,
      numericAttrs: new Set(input.numericAttrs),
      ...(input.brand ? { brand: input.brand } : {}),
    });
    if (input.state.page > listing.totalPages || listing.items.length === 0) return null;
    const [tCategory, tProduct, messages] = await Promise.all([
      getTranslations({ locale, namespace: "category" }),
      getTranslations({ locale, namespace: "product" }),
      getMessages({ locale }),
    ]);
    const to = listing.from + listing.items.length - 1;
    return {
      page: input.state.page,
      limit: input.state.limit,
      total: listing.total,
      showing: tCategory("showing", {
        from: formatNumber(listing.from),
        to: formatNumber(to),
        total: formatNumber(listing.total),
      }),
      grid: (
        <ProductGrid
          products={listing.items}
          locale={locale}
          t={tProduct}
          columns={3}
          view={input.state.view}
          quickView={{ cart: messages.cart as AbstractIntlMessages }}
        />
      ),
    };
  } catch (err) {
    console.error("load more failed", err);
    return null;
  }
}
