import { socialCustomerRoute } from "../../../../lib/social-customer";
import { FACEBOOK } from "../../../../modules/auth-facebook/service";

/** POST /store/customers/facebook (#920): lib/social-customer.ts. */
export const POST = socialCustomerRoute(FACEBOOK);
