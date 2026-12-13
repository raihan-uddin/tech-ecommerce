import { disconnectRoute } from "../../../../../lib/social-customer";
import { FACEBOOK } from "../../../../../modules/auth-facebook/service";

/** DELETE /store/customers/me/facebook (#920): "Disconnect" on Profile (lib/social-customer.ts). */
export const DELETE = disconnectRoute(FACEBOOK);
