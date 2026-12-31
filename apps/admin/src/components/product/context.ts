"use client";

import { createContext, useContext } from "react";
import type { PriceRights } from "../../lib/price.ts";
import type { Product } from "../../lib/product.ts";

/** What the screen draws as editable. The API decides what is saved. */
export type Rights = { text: boolean; edit: boolean; price: PriceRights };

export type ProductScreenContext = {
  product: Product;
  rights: Rights;
  /** Core POST /admin/products/:id after the "changed meanwhile" check; throws ApiError. */
  save: (body: Record<string, unknown>) => Promise<void>;
  /** Reads the product again and fills every card anew. */
  reload: () => Promise<void>;
};

export const ProductContext = createContext<ProductScreenContext | null>(null);

export function useProduct(): ProductScreenContext {
  const ctx = useContext(ProductContext);
  if (!ctx) throw new Error("useProduct outside the product screen");
  return ctx;
}
