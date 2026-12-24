import type { ModuleProviderExports } from "@medusajs/framework/types";
import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import RedisLocking from "@medusajs/medusa/locking-redis";
import ShopperRedisLocking from "./service";

// Medusa's Redis locks (same options, same connection, same keys) with our service on top.
export default ModuleProvider(Modules.LOCKING, {
  services: [ShopperRedisLocking],
  loaders: (RedisLocking as unknown as ModuleProviderExports).loaders,
});
