import type messages from "../messages/en.json";

// Typed message keys: t("unknown.key") fails `pnpm typecheck` (#54 CI check, part 1).
// test/messages.test.ts checks that bn.json has exactly the same keys (part 2).
declare module "next-intl" {
  interface AppConfig {
    Locale: "en" | "bn";
    Messages: typeof messages;
  }
}
