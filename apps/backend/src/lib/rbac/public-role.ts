import { countingKeys } from "./matrix";

/** A role as the admin API gives it (#282, #287): no internal id, only the keys that count. */
export function publicRole<
  R extends {
    key: string;
    name: unknown;
    description: unknown;
    is_default: boolean;
    base_role_key: string | null;
    mfa_required: boolean;
    permissions: string[];
  },
>({ key, name, description, is_default, base_role_key, mfa_required, permissions }: R) {
  return {
    key,
    name,
    description,
    is_default,
    base_role_key,
    mfa_required,
    permissions: countingKeys({ is_default }, permissions),
  };
}
