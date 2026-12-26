/**
 * A backend id (`cart_…`, `cali_…`, `order_…`) that came from a cookie, a form or an address. Ids
 * are checked for their form before they are used; anything else is no id.
 */
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,64}$/.test(value);
