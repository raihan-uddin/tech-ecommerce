import type { ICartModuleService, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { installAmount } from "../order-installation";
import { packageOf } from "./cart-line";
import { engine, engineInput } from "./index";
import { evaluateSecurityPackage, SecurityEvaluateBody } from "./security";
import { EvaluateBody } from "./validators";

type Line = {
  id: string;
  metadata?: Record<string, unknown> | null;
};

/** The package priced again from the state it was added with (`metadata.package.edit`). */
function priceAgain(container: MedusaContainer, edit: string) {
  const { builder, answers, picks } = JSON.parse(Buffer.from(edit, "base64url").toString()) as {
    builder?: unknown;
    answers?: unknown;
    picks?: unknown;
  };
  const request = { answers, ...(picks ? { picks } : {}) };
  return builder === "security"
    ? evaluateSecurityPackage(container, SecurityEvaluateBody.parse(request))
    : engineInput(container).then(({ catalogue, ctx }) =>
        engine.evaluate(EvaluateBody.parse(request), catalogue, ctx),
      );
}

/**
 * Keeps the installation amount with each package (`install_amount`), just before the order: the
 * order's lines carry it from there (issue 2106). It is the engine's own amount for today, and
 * only when the checkout showed the same one (`shown`, by package id): the order never says a
 * figure the customer did not see, and what the browser sends is compared, never stored. It is
 * information only, so nothing here stops an order: otherwise the package has no amount.
 *
 * Only packages added with bands or per door are priced again; one that the shop now prices
 * another way (by phone, say) gets that way, with no amount. A package added while priced by
 * phone or by survey is left alone, also when the shop has switched to bands since: the
 * checkout showed it that way and sent no amount for it.
 *
 * With the cart module, not a cart workflow: those can end an open payment.
 */
export async function keepInstallationAmounts(
  container: MedusaContainer,
  lines: Line[],
  shown: Record<string, number>,
) {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const pkg = packageOf(line);
    if (pkg?.install === "band" || pkg?.install === "per_door") {
      groups.set(pkg.id, [...(groups.get(pkg.id) ?? []), line]);
    }
  }
  for (const [id, group] of groups) {
    try {
      const pkg = packageOf(group[0])!;
      let { install } = pkg;
      let amount: number | null = null;
      try {
        const result = await priceAgain(container, pkg.edit);
        install = result.installation.mode;
        const today = installAmount(result.installation.amount);
        if (result.status === "ok" && Object.hasOwn(shown, id) && shown[id] === today) {
          amount = today;
        }
      } catch (err) {
        warn(container, id, err);
      }
      if (install === pkg.install && amount === (pkg.install_amount ?? null)) continue;
      await container.resolve<ICartModuleService>(Modules.CART).updateLineItems(
        group.map((line) => ({
          id: line.id,
          metadata: {
            ...line.metadata,
            package: { ...packageOf(line)!, install, install_amount: amount },
          },
        })),
      );
    } catch (err) {
      warn(container, id, err);
    }
  }
}

const warn = (container: MedusaContainer, id: string, err: unknown) =>
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .warn(`[builder] installation of ${id} not worked out for the order: ${String(err)}`);
