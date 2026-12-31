import type { ICartModuleService, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { BuilderSettings } from "@technova/clients/builder" with {
  "resolution-mode": "import",
};
import type { EngineContext, Part } from "@technova/clients/builder-parts" with {
  "resolution-mode": "import",
};
import type {
  DOOR_TYPES as DoorTypes,
  LOCK_REQUEST_CONTACT as LockRequestContact,
  SecurityAnswers,
  SecurityEvaluateRequest,
  SecurityResult,
  TerminalOption,
} from "@technova/clients/builder-security" with { "resolution-mode": "import" };
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";
import { createProductRequestWorkflow } from "../../workflows/demand/store-demand";
import { bdMobile } from "../bd-mobile-schema";
import { assertDemandOn } from "../demand-settings";
import { digest } from "../rate-limit";
import { engineInput, logUncosted, quotedContext } from "./index";
import { securityLabel } from "./label";
import { PLACES, SeenPricesBody } from "./validators";

/**
 * The Security Package Builder on the server (issue 606): its request bodies, today's answer from
 * the shared rules, and the request for a lock that is out of stock. Everything here is behind
 * the `security_builder` switch.
 */

// TypeScript ESM, loaded by Node's type stripping (as in ./index.ts).
const engineSpecifier: string = "@technova/clients/builder-security-engine";
const contractSpecifier: string = "@technova/clients/builder-security";
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const { evaluateSecurity, securityTerminals } = require(engineSpecifier) as {
  securityTerminals(
    req: SecurityEvaluateRequest,
    catalogue: Part[],
    ctx: EngineContext,
  ): TerminalOption[];
  evaluateSecurity(
    req: SecurityEvaluateRequest,
    catalogue: Part[],
    ctx: EngineContext,
  ): SecurityResult;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DOOR_TYPES, LOCK_REQUEST_CONTACT } = require(contractSpecifier) as {
  DOOR_TYPES: typeof DoorTypes;
  LOCK_REQUEST_CONTACT: typeof LockRequestContact;
};

const COMMON = {
  place: z.enum(PLACES),
  backup_power: z.boolean().optional(),
  installation: z
    .strictObject({
      choice: z.enum(["install", "self"]),
      outside_dhaka: z.boolean().optional(),
    })
    .optional(),
};

export const SecurityAnswersBody = z.discriminatedUnion("purpose", [
  z.strictObject({ purpose: z.literal("attendance"), ...COMMON }),
  z.strictObject({
    purpose: z.enum(["access", "access_attendance"]),
    // How many doors in all is a rule (it answers "ask an engineer"), not a bad request.
    doors: z
      .array(z.strictObject({ type: z.enum(DOOR_TYPES), count: z.number().int().min(1).max(99) }))
      .min(1)
      .refine((d) => new Set(d.map((x) => x.type)).size === d.length, "each door type once"),
    // Required: a question nobody answered must not read as "no fire or escape door".
    escape_door: z.boolean(),
    ...COMMON,
  }),
]);

/** POST /store/builder/security/evaluate. Variant ids only: every price comes from the shop. */
export const SecurityEvaluateBody = z.strictObject({
  answers: SecurityAnswersBody,
  picks: z
    .strictObject({
      terminal: z.strictObject({ variant_id: z.string().trim().min(1).max(100) }).optional(),
    })
    .optional(),
  seen_prices: SeenPricesBody.optional(),
});
export type SecurityEvaluateBody = z.infer<typeof SecurityEvaluateBody>;

/** Answers as they go into a link or a view that opens the package again: the door question is not
 * answered beforehand there. */
export const withoutDoorAnswer = (answers: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(answers).filter(([key]) => key !== "escape_door"));

/** POST /store/builder/security/share: the answers and the terminal (never prices). */
export const SecurityShareBody = z.strictObject({ request: SecurityEvaluateBody });
/** POST /store/builder/security/quote: the same, with the PDF's language. */
export const SecurityQuoteBody = z.strictObject({
  request: SecurityEvaluateBody,
  locale: z.enum(["en", "bn"]),
});

export type SecurityQuoteBody = z.infer<typeof SecurityQuoteBody>;

/** Who to call about a requested lock. */
export const RequestContactBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  phone: bdMobile,
  locale: z.enum(["en", "bn"]).default("en"),
});
export type RequestContact = z.infer<typeof RequestContactBody>;

/**
 * The package for these answers, from today's catalogue, prices and stock. `draft`: the rules of
 * an admin "Test a build" instead of the saved ones. `quoted`: to accept a quotation, with the
 * margin limit it was sent under (issue 2167).
 */
export async function evaluateSecurityPackage(
  container: MedusaContainer,
  body: SecurityEvaluateBody,
  draft?: BuilderSettings,
  quoted = false,
): Promise<SecurityResult> {
  const { catalogue, ctx } = await engineInput(container, draft);
  const result = evaluateSecurity(body, catalogue, quoted ? quotedContext(ctx) : ctx);
  logUncosted(container.resolve(ContainerRegistrationKeys.LOGGER), result, catalogue);
  return result;
}

/** `PackageNotReady` for a Security package. */
export class SecurityNotReady extends Error {
  constructor(readonly result: SecurityResult) {
    super(`package is ${result.status}`);
  }
}

/** The package has a requested lock and nobody to call about it. */
export class ContactNeeded extends Error {
  readonly text = LOCK_REQUEST_CONTACT;
  constructor(readonly requested: SecurityResult["requested"]) {
    super(LOCK_REQUEST_CONTACT.en);
  }
}

/**
 * Stores what the package asks for (`requested`) as product requests, staff's list of people to
 * call. Runs before the cart changes, so a finished package never lacks its request; a repeat
 * (a retry, the package edited and added again) keeps the one open request per account (a guest:
 * per mobile), mobile, lock and quantity. A customer gets a request of their own even when a guest
 * or another account asked with that mobile, like stock alerts (issue 1095). The answer never says
 * whether there was one.
 */
export async function requestLocks(
  container: MedusaContainer,
  cartId: string,
  input: {
    answers: SecurityAnswers;
    requested: SecurityResult["requested"];
    contact?: RequestContact;
    customerId: string | null;
  },
): Promise<void> {
  const { requested, contact } = input;
  if (!requested.length) return;
  if (!contact) throw new ContactNeeded(requested);
  await assertDemandOn(container, "product_requests");
  const [cart] = await container
    .resolve<ICartModuleService>(Modules.CART)
    .listCarts({ id: cartId }, { select: ["id", "completed_at"], take: 1 });
  if (!cart || cart.completed_at) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Cart ${cartId} was not found`);
  }
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  // One at a time per mobile, so two clicks cannot both find nothing.
  await container.resolve(Modules.LOCKING).execute(
    `security-request:${digest(contact.phone)}`,
    async () => {
      for (const { variant_id, quantity } of requested) {
        const same = {
          customer_id: input.customerId,
          phone: contact.phone,
          variant_id,
          quantity,
          status: "open" as const,
        };
        const [open] = await demand.listProductRequests(same, { select: ["id"], take: 1 });
        if (open) continue;
        await createProductRequestWorkflow(container).run({
          input: {
            ...contact,
            variant_id,
            quantity,
            customer_id: input.customerId,
            note: securityLabel(input.answers).en,
          },
        });
      }
    },
    { timeout: 10 },
  );
}
