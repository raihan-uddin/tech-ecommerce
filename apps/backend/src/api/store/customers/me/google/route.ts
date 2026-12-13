import { disconnectRoute } from "../../../../../lib/social-customer";
import { GOOGLE } from "../../../../../modules/auth-google/service";

/** DELETE /store/customers/me/google (#920): "Disconnect" on Profile (lib/social-customer.ts). */
export const DELETE = disconnectRoute(GOOGLE);
