import { CSVNormalizer, MedusaError } from "@medusajs/framework/utils";
import { stripSuccessorKeys } from "../../lib/discontinued";
import { checkProductText } from "../../lib/product-text-guard";

type ImportedProducts = {
  toCreate: Record<string, { metadata?: unknown }>;
  toUpdate: Record<string, { metadata?: unknown }>;
};

/**
 * Medusa's CSV import (`POST /admin/products/import` and `/imports`) reads a "Product Metadata"
 * column and runs the batch workflow itself, past the guard on `POST /admin/products/batch`
 * (issue 1316). Both routes turn rows into products with this one normaliser, and the confirm
 * step only writes what it returned, so its result is stripped like any other product write.
 * A middleware would have to read the file the way Medusa does, and the two routes already use
 * different CSV readers; Medusa has no hook between reading the file and the write.
 *
 * This folder is loaded in every mode (server and worker).
 */
const proccess = CSVNormalizer.prototype.proccess;

CSVNormalizer.prototype.proccess = function (this: CSVNormalizer, ...args) {
  const products = proccess.apply(this, args) as ImportedProducts;
  for (const group of [products.toCreate, products.toUpdate]) {
    for (const product of Object.values(group)) {
      stripSuccessorKeys(product);
      // The product text keys of issue 303 keep the content route's rules here too.
      const error = checkProductText(product);
      if (error) throw new MedusaError(MedusaError.Types.INVALID_DATA, error);
    }
  }
  return products as ReturnType<typeof proccess>;
};
