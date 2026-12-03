import { MedusaService } from "@medusajs/framework/utils";
import { decryptJson } from "../../lib/secrets/encryption";
import { connectorDef, CONNECTORS, type ConnectorDef } from "./catalog";
import { IntegrationConnector } from "./models/integration-connector";

export type Credentials = Record<string, string>;

export type ConnectorRow = {
  id: string;
  slug: string;
  environment: "sandbox" | "live";
  enabled: boolean;
  settings: Record<string, unknown> | null;
  credentials: string | null;
  last_test_at: Date | null;
  last_test_ok: boolean | null;
  last_test_message: string | null;
};

/** Decrypted config, for server code only (providers). Never send it to a browser. */
export type ConnectorConfig = {
  slug: string;
  enabled: boolean;
  environment: "sandbox" | "live";
  settings: Record<string, unknown>;
  credentials: Credentials;
};

/** Shown for a secret: whether it is set, and its last 4 characters only when it is long. */
export type SecretStatus = { set: boolean; last4: string | null };

export const LAST4_MIN_LENGTH = 12;

export function secretStatus(value: string | undefined): SecretStatus {
  if (!value) return { set: false, last4: null };
  return { set: true, last4: value.length >= LAST4_MIN_LENGTH ? value.slice(-4) : null };
}

/** Applies a write-only patch: a string sets the field, null clears it, a missing key keeps it. */
export function mergeCredentials(
  current: Credentials,
  patch: Record<string, string | null> | undefined,
): { next: Credentials; changed: string[] } {
  const next = { ...current };
  const changed: string[] = [];
  for (const [field, value] of Object.entries(patch ?? {})) {
    if (value === null) {
      if (field in next) changed.push(field);
      delete next[field];
    } else if (next[field] !== value) {
      next[field] = value;
      changed.push(field);
    }
  }
  return { next, changed };
}

export function readCredentials(row: Pick<ConnectorRow, "credentials"> | null): Credentials {
  return row?.credentials ? decryptJson<Credentials>(row.credentials) : {};
}

/** The admin view of a connector: never a secret value. */
export function publicView(slug: string, def: ConnectorDef, row: ConnectorRow | null) {
  const creds = readCredentials(row);
  const secrets = Object.fromEntries(def.secrets.map((f) => [f, secretStatus(creds[f])]));
  const complete = def.secrets.every((f) => creds[f]);
  const environment = row?.environment ?? "sandbox";
  const status = !complete
    ? "not_connected"
    : row?.last_test_ok === false
      ? "error"
      : environment === "live"
        ? "connected"
        : "sandbox";
  return {
    slug,
    name: def.name,
    category: def.category,
    enabled: row?.enabled ?? false,
    environment,
    status,
    settings: row?.settings ?? {},
    secrets,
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

  /** Decrypted config, or null when the connector is unknown, never saved or switched off. */
  async getConfig(slug: string): Promise<ConnectorConfig | null> {
    const row = await this.getRow(slug);
    if (!row || !row.enabled || !connectorDef(slug)) return null;
    return {
      slug,
      enabled: row.enabled,
      environment: row.environment,
      settings: row.settings ?? {},
      credentials: readCredentials(row),
    };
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
