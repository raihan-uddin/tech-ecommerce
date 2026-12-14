import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Text } from "@medusajs/ui";

/**
 * Below the login form (zone login.after): who may sign in and what to do without a password.
 * English and Bangla, as the staff member's language is unknown before sign-in.
 */
const LoginHelpWidget = () => (
  <Text size="xsmall" className="text-center text-ui-fg-muted">
    For shop staff only. No account or locked out? Ask the shop owner.
    <br />
    <span lang="bn">শুধু দোকানের স্টাফদের জন্য। অ্যাকাউন্ট নেই বা ঢুকতে পারছেন না? মালিককে জানান।</span>
  </Text>
);

export const config = defineWidgetConfig({ zone: "login.after" });

export default LoginHelpWidget;
