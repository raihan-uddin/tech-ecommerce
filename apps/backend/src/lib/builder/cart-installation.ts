import type { ICartModuleService, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  installAmount,
  packageOf,
  storedInstallAmount,
  type CartPackageMeta,
} from "./cart-package";
import { builderEnabled, engine, engineInput, securityBuilderEnabled } from "./index";
import { evaluateSecurityPackage, SecurityEvaluateBody } from "./security";
import { EvaluateBody } from "./validators";

/**
 * The installation amount of the packages in a cart, worked out again just before the order
 * (issue 2106). What the field is: `installAmount` in cart-package.ts.
 */

type Line = {
  id: string;
  variant_id?: string | null;
  quantity?: unknown;
  metadata?: Record<string, unknown> | null;
};

export type PackageInstallation = {
  package_id: string;
  label: CartPackageMeta["label"];
  /** What the cart held before this run; undefined: it held none. */
  stored: number | null | undefined;
  /** What it holds now, and how it is priced now (`installation.mode`). */
  amount: number | null;
  mode: string;
};

/** Units per variant: "the same parts" is what is bought, not what it costs. */
const units = (lines: { variant_id?: string | null; quantity?: unknown }[]) => {
  const sum = new Map<string, number>();
  for (const l of lines) {
    if (l.variant_id) sum.set(l.variant_id, (sum.get(l.variant_id) ?? 0) + Number(l.quantity));
  }
  return sum;
};
const sameParts = (a: Map<string, number>, b: Map<string, number>) =>
  a.size === b.size && [...a].every(([id, n]) => b.get(id) === n);

/** The package priced again from the state it was added with; throws when that cannot be read. */
async function priceAgain(container: MedusaContainer, edit: string) {
  const state = JSON.parse(Buffer.from(edit, "base64url").toString()) as {
    builder?: unknown;
    answers?: unknown;
    picks?: unknown;
  };
  const request = { answers: state.answers, ...(state.picks ? { picks: state.picks } : {}) };
  if (state.builder === "security") {
    if (!(await securityBuilderEnabled(container))) return null;
    return evaluateSecurityPackage(container, SecurityEvaluateBody.parse(request));
  }
  if (!(await builderEnabled(container))) return null;
  const { catalogue, ctx } = await engineInput(container);
  return engine.evaluate(EvaluateBody.parse(request), catalogue, ctx);
}

/**
 * Works out the installation of every package in the cart again and stores it where it differs,
 * with how it is priced. Answers one entry per package the engine answered for.
 *
 * "No answer" is not "no price": when the engine fails, the stored state cannot be read or the
 * builder is off, the stored value stays, it is logged, and the package has no entry. A package
 * whose parts in the cart are no longer the ones the engine gives has no amount (null).
 *
 * Written with the cart module, each line's whole `package` object: Medusa's cart workflows are
 * not used, since they can end an open payment session.
 */
export async function refreshPackageInstallations(
  container: MedusaContainer,
  lines: Line[],
): Promise<PackageInstallation[]> {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const id = packageOf(line)?.id;
    if (id) groups.set(id, [...(groups.get(id) ?? []), line]);
  }
  const out: PackageInstallation[] = [];
  const cartModule = container.resolve<ICartModuleService>(Modules.CART);
  for (const [id, group] of groups) {
    const pkg = packageOf(group[0])!;
    let amount: number | null;
    let mode: string;
    try {
      const result = await priceAgain(container, pkg.edit);
      if (!result) continue;
      const same = result.status === "ok" && sameParts(units(result.lines), units(group));
      amount = same ? installAmount(result.installation) : null;
      mode = result.installation.mode;
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(
          `package ${id}: installation not worked out again, the stored one stays: ${String(err)}`,
        );
      continue;
    }
    const stored = storedInstallAmount(pkg);
    if (stored !== amount || pkg.install !== mode) {
      await cartModule.updateLineItems(
        group.map((line) => ({
          id: line.id,
          metadata: {
            ...line.metadata,
            package: { ...packageOf(line)!, install: mode, install_amount: amount },
          },
        })),
      );
    }
    out.push({ package_id: id, label: pkg.label, stored, amount, mode });
  }
  return out;
}
