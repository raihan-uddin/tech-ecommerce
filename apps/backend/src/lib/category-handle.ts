import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, kebabCase, MedusaError } from "@medusajs/framework/utils";

/** What one part of a page address can hold: letters of any script, digits, "-" and "_". */
const HANDLE = /^[\p{L}\p{M}\p{N}_-]+$/u;

export const BAD_HANDLE =
  "Use only letters, digits and dashes in the handle, for example ip-cameras. / " +
  "হ্যান্ডেলে শুধু অক্ষর, সংখ্যা ও ড্যাশ ব্যবহার করুন, যেমন ip-cameras।";

/**
 * A category's handle is its page address. Core keeps whatever is typed, and without a handle it
 * makes one from the name that keeps every sign ("NVR / DVR"): such a page cannot be opened. A
 * typed handle is refused with the reason; one made from the name leaves those signs out. The admin
 * form always sends the handle, so a category that already has such a handle keeps it: its other
 * fields can still be edited.
 */
export async function categoryHandleGuard(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const bodies = [req.body, req.validatedBody] as (
    { name?: unknown; handle?: unknown } | undefined
  )[];
  const { name, handle } = bodies[0] ?? {};
  const refuse = () => next(new MedusaError(MedusaError.Types.INVALID_DATA, BAD_HANDLE));
  if (typeof handle === "string" && handle) {
    if (HANDLE.test(handle)) return next();
    if (!req.params.id) return refuse();
    try {
      const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "product_category",
        fields: ["handle"],
        filters: { id: req.params.id },
      });
      return data[0]?.handle === handle ? next() : refuse();
    } catch (err) {
      return next(err);
    }
  }
  if (!req.params.id && typeof name === "string") {
    const made = kebabCase(name)
      .split(/[^\p{L}\p{M}\p{N}_]+/u)
      .filter(Boolean)
      .join("-");
    if (!made) return refuse();
    for (const body of bodies) if (body) body.handle = made;
  }
  next();
}
