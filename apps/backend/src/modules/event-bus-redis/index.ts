import type { ModuleExports } from "@medusajs/framework/types";
import RedisEventBusModule from "@medusajs/medusa/event-bus-redis";
import RedisEventBusService from "./service";

// Medusa's Redis event bus (same options, same Redis connection loader, the same plain module
// definition) with our service on top: it reports an event that failed for good (issue 25).
// medusa-config.ts registers it under the event bus key.
const moduleDefinition: ModuleExports = {
  service: RedisEventBusService,
  loaders: RedisEventBusModule.loaders,
};

export default moduleDefinition;
