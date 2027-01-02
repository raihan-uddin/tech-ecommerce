import { isDeepStrictEqual } from "node:util";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import type { Context } from "@medusajs/framework/types";
import {
  generateEntityId,
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { decryptSecret, encryptSecret } from "../../lib/secrets/encryption";
import { connectorDef, CONNECTORS, type ConnectorDef, type FieldDef } from "./catalog";
import { IntegrationConnector } from "./models/integration-connector";
import { PaymentCheck } from "./models/payment-check";
import { WebhookEvent } from "./models/webhook-event";

export type Values = Record<string, string>;
/** Secret fields as encrypted envelopes, as stored. */
export type Envelopes = Record<string, string>;

export type ConnectorRow = {
  id: string;
  slug: string;
  settings: Values | null;
  credentials: Envelopes | null;
  last_test_at: Date | null;
  last_test_ok: boolean | null;
  last_test_message: string | null;
};

/** Decrypted values, for server code only (providers). Never send them to a browser. */
export type ConnectorConfig = { slug: string; values: Values };

export const MASK = "••••";
export const LAST4_MIN_LENGTH = 12;

/** GCM additional data: an envelope only decrypts for the connector and field it was made for. */
export const secretAad = (slug: string, field: string) => `${slug}.${field}`;

export const encryptField = (slug: string, field: string, value: string) =>
  encryptSecret(value, { aad: secretAad(slug, field) });

/** `••••1234` (last 4 only for secrets of 12+ characters, else `••••`); null when unset. */
export function maskSecret(value: string | undefined): string | null {
  if (!value) return null;
  return value.length >= LAST4_MIN_LENGTH ? `${MASK}${value.slice(-4)}` : MASK;
}

/** Every field's value, secrets decrypted. */
export function allValues(row: ConnectorRow | null): Values {
  const secrets = Object.fromEntries(
    Object.entries(row?.credentials ?? {}).map(([field, env]) => [
      field,
      decryptSecret(env, { aad: secretAad(row!.slug, field) }),
    ]),
  );
  return { ...(row?.settings ?? {}), ...secrets };
}

/** The settings after a save; null = the box was emptied. */
export function withPatch(before: Values, patch: Record<string, string | null>): Values {
  const next = Object.entries({ ...before, ...patch }).filter(
    (entry): entry is [string, string] => entry[1] !== null,
  );
  return Object.fromEntries(next);
}

export function isConfigured(def: ConnectorDef, values: Values): boolean {
  return def.fields.every((f) => !f.required || !!values[f.key]);
}

/**
 * Validates `{values}` from the admin screen and encrypts secrets, so plain secrets never leave
 * the request handler (not in workflow input, not in Redis). A blank secret means "keep"; a
 * blank non-secret field means "clear" (null). A value that is as it was `stored` is accepted, also
 * when the limits are stricter today: it must not keep the other boxes from being saved.
 */
export function prepareValues(
  slug: string,
  def: ConnectorDef,
  values: Values,
  stored: Values = {},
) {
  const settings: Record<string, string | null> = {};
  const secrets: Envelopes = {};
  const errors: string[] = [];
  for (const [key, raw] of Object.entries(values)) {
    const field = def.fields.find((f) => f.key === key);
    if (!field) {
      errors.push(`${key}: unknown field`);
      continue;
    }
    const value = raw.trim();
    if (!value) {
      if (!field.secret) settings[key] = null;
      continue;
    }
    if (!field.secret && value === stored[key]) {
      settings[key] = value;
      continue;
    }
    const parsed = field.schema.safeParse(value);
    if (!parsed.success) {
      // Only the first: the admin has the বাংলা of one sentence at a time.
      errors.push(`${key}: ✖ ${parsed.error.issues[0]!.message}`);
      continue;
    }
    if (field.secret) secrets[key] = encryptField(slug, key, parsed.data);
    else settings[key] = parsed.data;
  }
  return { settings, secrets, errors };
}

/**
 * Whether a saved key can be removed now; null when none is saved. An optional key can always go:
 * the connector falls back to what the field's label says. A key the connector needs can go only
 * when nothing depends on it, so one click never leaves checkout, booking, email or the admin
 * sign-in half working:
 * - a connector with an off switch must be off first (`switch_off`);
 * - one without a switch must not be fully set up (`in_use`); search metrics may stop at once.
 */
export function keyRemoval(
  def: ConnectorDef,
  values: Values,
  field: FieldDef,
): "ok" | "switch_off" | "in_use" | null {
  if (!values[field.key]) return null;
  if (!field.required || def.category === "analytics") return "ok";
  const offSwitch = def.fields.find(
    (f) => f.schema instanceof z.ZodEnum && (f.schema.options as string[]).includes("off"),
  );
  if (offSwitch) return (values[offSwitch.key] ?? "off") === "off" ? "ok" : "switch_off";
  return isConfigured(def, values) ? "in_use" : "ok";
}

/** The admin view of a connector: secrets only ever masked. */
export function publicView(slug: string, def: ConnectorDef, row: ConnectorRow | null) {
  const values = allValues(row);
  return {
    slug,
    name: def.name,
    category: def.category,
    // Lets the admin show the connector read-only; the server enforces it (connectorGuard).
    edit_requires: def.edit_requires ?? null,
    configured: isConfigured(def, values),
    fields: def.fields.map((f) => ({
      key: f.key,
      label: f.label,
      label_bn: f.label_bn,
      secret: !!f.secret,
      required: !!f.required,
      value: f.secret ? maskSecret(values[f.key]) : (values[f.key] ?? null),
      removal: f.secret ? keyRemoval(def, values, f) : null,
      // The allowed values of a fixed-list field, so the admin shows a select, not a text box.
      options: f.schema instanceof z.ZodEnum ? (f.schema.options as string[]) : null,
    })),
    last_test_at: row?.last_test_at ?? null,
    last_test_ok: row?.last_test_ok ?? null,
    last_test_message: row?.last_test_message ?? null,
  };
}

/**
 * Integrations connector store (#432). Writes go through the `update-integration-connector`
 * workflow (audited, fail-closed). `getConfig` is for server code only.
 */
class IntegrationsModuleService extends MedusaService({
  IntegrationConnector,
  PaymentCheck,
  WebhookEvent,
}) {
  async getRow(slug: string): Promise<ConnectorRow | null> {
    const [row] = await this.listIntegrationConnectors({ slug });
    return (row as ConnectorRow | undefined) ?? null;
  }

  /**
   * Writes `settings` and `credentials` as given. Medusa merges a JSON column on update, so a
   * field left out would stay: both columns are emptied first, in the same transaction.
   */
  @InjectTransactionManager()
  async replaceValues(
    { id, ...data }: Pick<ConnectorRow, "id" | "settings" | "credentials"> & Partial<ConnectorRow>,
    @MedusaContext() sharedContext: Context = {},
  ) {
    await this.updateIntegrationConnectors(
      { id, settings: null, credentials: null },
      sharedContext,
    );
    return await this.updateIntegrationConnectors({ id, ...data }, sharedContext);
  }

  /** Decrypted values, or null when the connector is unknown or not fully configured. */
  async getConfig(slug: string): Promise<ConnectorConfig | null> {
    const def = connectorDef(slug);
    if (!def) return null;
    const values = allValues(await this.getRow(slug));
    return isConfigured(def, values) ? { slug, values } : null;
  }

  async listViews() {
    const rows = (await this.listIntegrationConnectors({})) as ConnectorRow[];
    return Object.entries(CONNECTORS).map(([slug, def]) =>
      publicView(slug, def, rows.find((r) => r.slug === slug) ?? null),
    );
  }

  async view(slug: string) {
    const def = connectorDef(slug);
    return def ? publicView(slug, def, await this.getRow(slug)) : null;
  }

  /**
   * The result of "Test connection", for the row that was tested. False, and nothing is stored,
   * when its settings or keys were saved again since: the result is not about the new ones. Call
   * it under the connector's lock. The message never holds a key.
   */
  async saveTest(tested: ConnectorRow, ok: boolean, message: string | null): Promise<boolean> {
    const row = await this.getRow(tested.slug);
    if (
      !row ||
      !isDeepStrictEqual([row.settings, row.credentials], [tested.settings, tested.credentials])
    ) {
      return false;
    }
    await this.updateIntegrationConnectors({
      id: row.id,
      last_test_at: new Date(),
      last_test_ok: ok,
      last_test_message: message?.slice(0, 300) ?? null,
    });
    return true;
  }

  /**
   * Stores an inbound event once. `created` is false when the same event (same source, same
   * hash) is already stored: then only its `deliveries` count goes up. One statement, so two
   * arriving at once store one row and nothing can delete the row between the insert and the
   * count; any database error is thrown. `payload` must already be cut down to the fields the
   * source allows.
   */
  @InjectManager()
  async storeInboundEvent(
    event: {
      source: string;
      eventHash: string;
      reference?: string | null;
      payload: Record<string, unknown>;
    },
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<{ id: string; created: boolean }> {
    // xmax is 0 only on a row this statement inserted (an updated row carries the updater's id).
    const [row] = await sharedContext.manager!.execute<{ id: string; created: boolean }[]>(
      `insert into "webhook_event" ("id", "source", "event_hash", "reference", "payload")
       values (?, ?, ?, ?, ?::jsonb)
       on conflict ("source", "event_hash") where deleted_at is null
       do update set "deliveries" = "webhook_event"."deliveries" + 1, "updated_at" = now()
       returning "id", (xmax = 0) as "created"`,
      [
        generateEntityId(undefined, "whev"),
        event.source,
        event.eventHash,
        event.reference ?? null,
        JSON.stringify(event.payload),
      ],
    );
    return { id: row!.id, created: row!.created };
  }

  /** The row of a payment that starts now (issue 521). Never waits long: the shopper does too. */
  @InjectTransactionManager()
  async startPaymentCheck(
    row: Record<string, unknown>,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ) {
    await sharedContext.transactionManager!.execute("set local lock_timeout = '2s'");
    await this.createPaymentChecks(row, sharedContext);
  }

  /** Deletes inbound events not touched since `before`; the number deleted. */
  @InjectManager()
  async pruneInboundEvents(
    before: Date,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<number> {
    const rows = await sharedContext.manager!.execute<{ id: string }[]>(
      `delete from "webhook_event" where "updated_at" < ? returning "id"`,
      [before],
    );
    return rows.length;
  }
}

export default IntegrationsModuleService;
