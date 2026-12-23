import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { normalizeBdMobile } from "./bd-mobile";
import { engine, engineInput } from "./builder";
import { reopenPicks } from "./builder/quote";
import { EvaluateBody } from "./builder/validators";
import { sendBrevoEmail, type BrevoConfig } from "./email/brevo";
import { formatPrice } from "./email/format";
import { orderAlertRecipients } from "./email/order-emails";
import { escapeHtml } from "./email/templates";
import { storedLines, type StoredLine } from "./quotation";
import { DEMAND_MODULE } from "../modules/demand";
import { LEAD_KINDS } from "../modules/demand/models/demand";
import type DemandModuleService from "../modules/demand/service";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";

/**
 * Package Builder leads (issue 610, spec §7.2): "Book site survey" and "Talk to an engineer",
 * with the package attached. A guest form like the contact form: the row is stored first, then
 * the order-alert recipients get an email (the shop's only staff channel); a failed email is not
 * a failed request. No name, phone, area or note is ever logged.
 */

const DHAKA = "Asia/Dhaka";

/** Today in Bangladesh, "YYYY-MM-DD". */
export const dhakaToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: DHAKA }).format(now);

/**
 * What is wrong with a preferred date, or null. The storefront's "Needed by" rule (issue 1311):
 * a real calendar date from today in Bangladesh up to two years ahead.
 */
export function preferredDateError(value: string, now = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Use a date as YYYY-MM-DD";
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || !d.toISOString().startsWith(value)) return "Not a real date";
  const today = dhakaToday(now);
  if (value < today) return "The date has passed";
  const latest = `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
  return value > latest ? "Pick a date within two years" : null;
}

const bdMobile = z
  .string()
  .max(40)
  .transform((v, ctx) => {
    const phone = normalizeBdMobile(v);
    if (!phone) {
      ctx.addIssue({ code: "custom", message: "Enter a Bangladesh mobile number (01XXXXXXXXX)" });
      return z.NEVER;
    }
    return phone;
  });

/**
 * POST /store/builder/leads. `request` is the builder's answers and picks (the package): the
 * server prices it again, never the browser's prices. `website` is a honeypot.
 */
export const StoreBuilderLead = z.strictObject({
  kind: z.enum(LEAD_KINDS),
  name: z.string().trim().min(1).max(120),
  phone: bdMobile,
  area: z.string().trim().min(2).max(120),
  preferred_date: z
    .string()
    .trim()
    .max(10)
    .superRefine((v, ctx) => {
      const error = preferredDateError(v);
      if (error) ctx.addIssue({ code: "custom", message: error });
    })
    .optional(),
  note: z.string().trim().max(1000).optional(),
  request: EvaluateBody.optional(),
  locale: z.enum(["en", "bn"]).default("en"),
  website: z.string().max(500).optional(),
});

export type BuilderLeadBody = z.infer<typeof StoreBuilderLead>;

/** The package as stored on a lead: what staff need to call back, and never a cost. */
export type LeadPackage = {
  request: Record<string, unknown>;
  status: BuildResult["status"];
  lines: StoredLine[];
  installation: { mode: BuildResult["installation"]["mode"]; amount: number | null };
  totals: { items: number; installation: number | null; total: number };
};

/** The package priced by the engine now, as a lead keeps it. */
export function leadPackage(
  request: NonNullable<BuilderLeadBody["request"]>,
  result: BuildResult,
): LeadPackage {
  return {
    // The answers and the parts the engine chose, so staff reopen the same package.
    request: { answers: request.answers, picks: reopenPicks(result, request.picks) },
    status: result.status,
    lines: storedLines(result.lines),
    installation: { mode: result.installation.mode, amount: result.installation.amount },
    totals: {
      items: result.totals.items,
      installation: result.totals.installation,
      total: result.totals.total,
    },
  };
}

/** Stores the lead (the package priced again on the server) and returns its request number. */
export async function saveBuilderLead(
  scope: MedusaContainer,
  body: BuilderLeadBody,
): Promise<{ lead_number: string; package: LeadPackage | null }> {
  let pkg: LeadPackage | null = null;
  if (body.request) {
    const { catalogue, ctx } = await engineInput(scope);
    pkg = leadPackage(body.request, engine.evaluate(body.request, catalogue, ctx));
  }
  const demand = scope.resolve<DemandModuleService>(DEMAND_MODULE);
  const lead_number = await demand.nextLeadNumber();
  await demand.createBuilderLeads({
    lead_number,
    kind: body.kind,
    name: body.name,
    phone: body.phone,
    area: body.area,
    ...(body.preferred_date ? { preferred_date: body.preferred_date } : {}),
    ...(body.note ? { note: body.note } : {}),
    // The json column is typed as an object.
    package: pkg as unknown as Record<string, unknown> | null,
    locale: body.locale,
  });
  return { lead_number, package: pkg };
}

/** One line: any run of whitespace (newlines included) becomes a space. Safe in a subject. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

const KIND_LABEL: Record<BuilderLeadBody["kind"], string> = {
  site_survey: "Site survey",
  engineer: "Talk to an engineer",
};

/** The staff email for a lead (English: staff read it). */
export function renderLeadEmail(b: BuilderLeadBody, leadNumber: string, pkg: LeadPackage | null) {
  const number = oneLine(leadNumber);
  const rows: [string, string][] = [
    ["Request", number],
    ["Type", KIND_LABEL[b.kind]],
    ["Name", b.name],
    ["Mobile", b.phone],
    ["Area", b.area],
  ];
  if (b.preferred_date) rows.push(["Preferred date", b.preferred_date]);
  rows.push(["Language", b.locale === "bn" ? "Bangla" : "English"]);
  const lines = pkg
    ? [
        ...pkg.lines.map((l) => `${l.quantity} × ${l.title}`),
        `Parts: ${formatPrice(pkg.totals.items)}`,
        `Total: ${formatPrice(pkg.totals.total)} (package ${pkg.status})`,
      ]
    : ["No package attached."];
  const text =
    `${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n` +
    (b.note ? `${b.note}\n\n` : "") +
    `Package:\n${lines.join("\n")}\n`;
  const html =
    `<p><b>New Package Builder request</b></p><table>` +
    rows
      .map(([k, v]) => `<tr><td><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v)}</td></tr>`)
      .join("") +
    `</table>` +
    (b.note ? `<p style="white-space:pre-wrap">${escapeHtml(b.note)}</p>` : "") +
    `<p><b>Package</b></p><ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
  return {
    subject: `${KIND_LABEL[b.kind]} ${number} from ${oneLine(b.name).slice(0, 80)}`,
    text,
    html,
  };
}

/**
 * Emails a lead to the order-alert recipients through the `email` connector, like the contact
 * form. False when the connector or the recipients are not set up; throws when Brevo refuses.
 */
export async function sendBuilderLead(
  scope: MedusaContainer,
  body: BuilderLeadBody,
  leadNumber: string,
  pkg: LeadPackage | null,
): Promise<boolean> {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  const [config, recipients] = await Promise.all([
    scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).getConfig("email"),
    orderAlertRecipients(scope),
  ]);
  if (!config || !recipients.length) {
    logger.warn("builder lead: no email connector or order-alert recipients; email not sent");
    return false;
  }
  await sendBrevoEmail(config.values as unknown as BrevoConfig, {
    to: recipients.map((email) => ({ email })),
    ...renderLeadEmail(body, leadNumber, pkg),
    tags: ["builder-lead"],
  });
  return true;
}
