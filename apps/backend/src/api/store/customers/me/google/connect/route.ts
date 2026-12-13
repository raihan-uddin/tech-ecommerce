import { connectRoute } from "../../../../../../lib/social-customer";
import { GOOGLE } from "../../../../../../modules/auth-google/service";

/**
 * POST /store/customers/me/google/connect (#920): "Connect" on Profile. The body is the code and
 * state the provider sent back to the storefront; our provider checks them as for a sign-in.
 */
export const POST = connectRoute(GOOGLE);
