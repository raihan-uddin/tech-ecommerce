// Build step: validate every clients/<id>/client.json and write the JSON Schema used by editors.
// Fails (exit 1) with a readable message when any client config is invalid.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { clientSchema, defaultClientsDir, listClients, loadClient } from "../src/index.ts";

const ids = listClients();
let failed = false;
for (const id of ids) {
  try {
    loadClient(id);
    console.log(`✔ clients/${id}/client.json`);
  } catch (err) {
    console.error(`✖ ${(err as Error).message}`);
    failed = true;
  }
}

const schema = z.toJSONSchema(clientSchema, { io: "input" });
writeFileSync(
  join(defaultClientsDir, "client.schema.json"),
  JSON.stringify(schema, null, 2) + "\n",
);

if (failed || ids.length === 0) process.exit(1);
