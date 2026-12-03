import { MedusaService } from "@medusajs/framework/utils";
import { decryptJson } from "../../lib/secrets/encryption";
import { connectorDef, CONNECTORS, type ConnectorDef } from "./catalog";
import { IntegrationConnector } from "./models/integration-connector";

export type Values = Record<string, string>;

export type ConnectorRow = {
  id: string;
  slug: string;
  settings: Values | null;
  credentials: string | null;
  last_test_at: Date | null;
  last_test_ok: boolean | null;
  last_test_message: string | null;
};

/** Decrypted values, for server code only (providers). Never send them to a browser. */
export type ConnectorConfig = { slug: string; values: Values };

export const MASK = "••••";
export const LAST4_MIN_LENGTH = 12;

/** `••••1234` (last 4 only for secrets of 12+ characters, else `••••`); null when unset. */
export function maskSecret(value: string | undefined): string | null {
  if (!value) return null;
  return value.length >= LAST4_MIN_LENGTH ? `${MASK}${value.slice(-4)}` : MASK;
}

export function readCredentials(row: Pick<ConnectorRow, "credentials"> | null): Values {
  return row?.credentials ? decryptJson<Values>(row.credentials) : {};
}

/** Every field's value, secrets decrypted. */
export function allValues(row: ConnectorRow | null): Values {
  return { ...(row?.settings ?? {}), ...readCredentials(row) };
}

export function isConfigured(def: ConnectorDef, values: Values): boolean {
  return def.fields.every((f) => !f.required || !!values[f.key]);
}

/** The admin view of a connector: secrets only ever masked. */
export function publicView(slug: string, def: ConnectorDef, row: ConnectorRow | null) {
  const values = allValues(row);
  return {
    slug,
    name: def.name,
    category: def.category,
    configured: isConfigured(def, values),
    fields: def.fields.map((f) => ({
      key: f.key,
      label: f.label,
      secret: !!f.secret,
      required: !!f.required,
      value: f.secret ? maskSecret(values[f.key]) : (values[f.key] ?? null),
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
class IntegrationsModuleService extends MedusaService({ IntegrationConnector }) {
  async getRow(slug: string): Promise<ConnectorRow | null> {
    const [row] = await this.listIntegrationConnectors({ slug });
    return (row as ConnectorRow | undefined) ?? null;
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
}

export default IntegrationsModuleService;
