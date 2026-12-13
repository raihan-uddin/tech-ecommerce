import { socialCustomerRoute } from "../../../../lib/social-customer";
import { GOOGLE } from "../../../../modules/auth-google/service";

/** POST /store/customers/google (#920): lib/social-customer.ts. */
export const POST = socialCustomerRoute(GOOGLE);
