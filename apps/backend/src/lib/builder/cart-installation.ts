import type { ICartModuleService, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { installAmount } from "../order-installation";
import { packageOf } from "./cart-line";
import { engine, engineInput } from "./index";
import { evaluateSecurityPackage, SecurityEvaluateBody } from "./security";
import { EvaluateBody } from "./validators";

type Line = {
  id: string;
  variant_id?: string | null;
  quantity?: unknown;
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

/** The same parts in the same numbers, else the amount is for another package. */
function sameParts(a: Line[], b: { variant_id: string; quantity: number }[]) {
  const key = (lines: Pick<Line, "variant_id" | "quantity">[]) =>
    lines
      .map((l) => `${l.variant_id}:${Number(l.quantity)}`)
      .sort()
      .join("|");
  return key(a) === key(b);
}

/**
 * Keeps today's installation amount with each package that has one (`install_amount`), just
 * before the order: the order's lines carry it from there (issue 2106). The cart and the checkout
 * do not read it, they ask the engine. It is information only, so nothing here stops an order:
 * without an answer the package has no amount.
 *
 * A package whose installation is priced by phone is left alone: no amount is ever kept for it.
 * One that the shop now prices another way than when it was added gets that way.
 *
 * With the cart module, not a cart workflow: those can end an open payment.
 */
export async function keepInstallationAmounts(container: MedusaContainer, lines: Line[]) {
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
        if (result.status === "ok" && sameParts(group, result.lines)) {
          amount = installAmount(result.installation.amount);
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
