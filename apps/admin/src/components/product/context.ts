"use client";

import { createContext, useContext } from "react";
import type { PriceRights } from "../../lib/price.ts";
import type { Product } from "../../lib/product.ts";

/** What the screen draws as editable. The API decides what is saved. */
export type Rights = {
  text: boolean;
  edit: boolean;
  price: PriceRights;
  stockView: boolean;
  stockEdit: boolean;
  /** The activity card (issue 2364): `audit.view`. */
  audit: boolean;
  /** Hide from Google (`seo_noindex`): catalogue.edit, or catalogue.edit_content with content.publish. */
  noindex: boolean;
  /** The Owner: may save a sale below the minimum margin, with a reason (issue 2390). */
  owner?: boolean;
};

/** What a save sends, or how to make it once the save's turn has come (`now`: the version then). */
export type SaveBody =
  Record<string, unknown> | ((now: string) => Promise<Record<string, unknown>>);

export type ProductScreenContext = {
  product: Product;
  rights: Rights;
  /**
   * Core POST /admin/products/:id after the "changed meanwhile" check; throws ApiError. `fresh`:
   * the body was made from the product as it is now, not from what the card was filled with, so
   * unsaved text in the card that is out of date does not hold it up (a photo upload, issue 2450).
   * A body that replaces a list read earlier is a function: a save may wait for another one, and
   * what was read before the wait can be out of date.
   */
  save: (body: SaveBody, fresh?: boolean) => Promise<void>;
  /**
   * POST to one of the product's own routes (details, attributes) after the same "changed
   * meanwhile" check, then reads the product again; throws ApiError.
   */
  send: <T>(path: `/admin/products/${string}`, body: Record<string, unknown>) => Promise<T>;
  /**
   * Reads the product again and fills anew the card named `scope` (its "Load again"), else every
   * card. The other cards keep what was typed in them (review of #2409).
   */
  reload: (scope?: string) => Promise<void>;
  /**
   * Reads the product again and leaves the card named `scope` as it is, so a window over it stays
   * open (issue 2450). The other cards as in `reload`; throws ApiError when it cannot be read.
   */
  refresh: (scope: string) => Promise<void>;
  /** A part of the card named `scope` has unsaved changes (on), or no longer (off). */
  markDirty: (scope: string, on: boolean) => void;
};

export const ProductContext = createContext<ProductScreenContext | null>(null);

/** The card a part of the screen belongs to, for its own "Load again". */
export const CardScope = createContext<string | undefined>(undefined);

export function useProduct(): ProductScreenContext {
  const ctx = useContext(ProductContext);
  if (!ctx) throw new Error("useProduct outside the product screen");
  return ctx;
}
