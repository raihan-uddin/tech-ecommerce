/**
 * What a cart line says about its builder package or quotation. No imports: `cart-owner.ts` reads
 * these too, and `cart-package.ts` reaches it again through the quotation, invoice and email code.
 */

export type CartPackageMeta = {
  id: string;
  /** What the line is in the package (a `LineRole`). */
  role: string;
  /** The group header, made by the server (`packageLabel`), e.g. "CCTV package · Home / flat · 4 cameras". */
  label: { en: string; bn: string };
  /** The builder state to open with "Edit in builder" (`editState`: the storefront's `?p=`). */
  edit: string;
  /** How the package's installation is priced (the result's `installation.mode`); never a line. */
  install: string;
  /**
   * What it costs in taka, put there just before the order (`keepInstallationAmounts`); null or
   * missing: not known. Paid when the shop installs, in no total. Never with `install: "phone"`.
   */
  install_amount?: number | null;
  /**
   * Security: locks the customer asked for that are not enough in stock, so in no line. They go
   * with the lines into the order, where staff read whom to call about them.
   */
  requested?: { variant_id: string; title: string; quantity: number }[];
};

/** The id the package route makes (`pkg_` + 16 hex); the storefront reads the same pattern. */
export const PACKAGE_ID = /^pkg_[a-f0-9]{8,32}$/;

export const packageOf = (
  line: { metadata?: Record<string, unknown> | null } | null | undefined,
) => {
  const p = line?.metadata?.package as Partial<CartPackageMeta> | undefined;
  return p && typeof p === "object" && typeof p.id === "string" && PACKAGE_ID.test(p.id)
    ? (p as CartPackageMeta)
    : null;
};

/**
 * What a cart line from an accepted quotation carries (issue 2054). The customer accepted this
 * price: Medusa takes no promotion off a line that is not discountable, automatic or typed.
 * Other lines of the cart keep theirs. `quotation_accept` is the attempt that added the line.
 */
export const quotationLine = (attempt: string) => ({
  is_discountable: false,
  metadata: { quotation_accept: attempt },
});

/** The accept attempt that added a quotation's line (`quotationLine`); null for any other line. */
export const quotationOf = (line: {
  is_discountable?: boolean | null;
  metadata?: Record<string, unknown> | null;
}) => {
  const attempt = line.metadata?.quotation_accept;
  return line.is_discountable === false && typeof attempt === "string" ? attempt : null;
};
