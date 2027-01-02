"use client";

import {
  AddressFields,
  Alert,
  Button,
  ButtonLink,
  Checkbox,
  formatNumber,
  Input,
  PhoneInput,
  Radio,
} from "@technova/ui";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { saveAddress, type AddressState } from "../../lib/actions/account.ts";
import { keepTyped, safeAction } from "../../lib/safe-action.ts";
import {
  ADDRESS_LABELS,
  parseAddress,
  type AddressErrors,
  type AddressField,
  type SavedAddress,
} from "../../lib/addresses.ts";
import { tooLong } from "../../lib/checkout.ts";
import { useAreas } from "../checkout/useAreas.ts";

const FIELD_ORDER: AddressField[] = ["name", "phone", "division", "district", "area", "line"];
/** AddressFields names its inputs `address.<field>`. */
const ADDRESS_FIELDS: AddressField[] = ["division", "district", "area", "line"];

/**
 * Add / edit a saved address (F-35 252:54902 "form state", #222): the checkout's BD cascade
 * (AddressFields) plus name, mobile, label and default. Validated in the browser for instant
 * messages and again by the server action.
 */
export function AddressForm({
  locale,
  address,
  defaults,
  cancelHref,
}: {
  locale: "en" | "bn";
  /** The address being edited; none when adding. */
  address?: SavedAddress;
  /** Name and mobile for a new address (the customer's own). */
  defaults: { name: string; phone: string; isDefault: boolean };
  cancelHref: string;
}) {
  const t = useTranslations("account");
  const tCheckout = useTranslations("checkout");
  const areas = useAreas(locale);
  const [state, action, pending] = useActionState<AddressState, FormData>(
    safeAction(saveAddress, () => ({ status: "error" }), keepTyped),
    {
      status: "idle",
    },
  );
  const [clientErrors, setClientErrors] = useState<AddressErrors | null>(null);
  const errors = clientErrors ?? (state.status === "invalid" ? state.errors : {});
  const message = (f: AddressField) => {
    const e = errors[f];
    if (!e) return undefined;
    if (e === "required") return tCheckout("required");
    if (e === "long") return tCheckout("tooLong", tooLong(f));
    return f === "phone" ? tCheckout("phoneInvalid") : tCheckout("districtInvalid");
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const parsed = parseAddress(fd);
    if (!parsed.ok) {
      setClientErrors(parsed.errors);
      const first = FIELD_ORDER.find((f) => parsed.errors[f])!;
      const name = ADDRESS_FIELDS.includes(first) ? `address.${first}` : first;
      form.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
      return;
    }
    setClientErrors(null);
    startTransition(() => action(fd));
  };

  return (
    <form action={action} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      {address ? <input type="hidden" name="id" value={address.id} /> : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Input
          label={t("fullName")}
          name="name"
          autoComplete="name"
          required
          defaultValue={address?.name ?? defaults.name}
          error={message("name")}
        />
        <PhoneInput
          label={t("mobile")}
          name="phone"
          required
          defaultValue={address?.phone ?? defaults.phone}
          invalidMessage={tCheckout("phoneInvalid")}
          error={message("phone")}
        />
      </div>
      <AddressFields
        locale={locale}
        labels={{
          division: tCheckout("division"),
          district: tCheckout("district"),
          area: tCheckout("area"),
          line: tCheckout("line"),
          choose: tCheckout("choose"),
          areaHint: tCheckout("areaHint"),
          areaUse: (text) => tCheckout("areaUse", { text }),
          areaResults: (count) => tCheckout("areaResults", { count, n: formatNumber(count) }),
          areaClear: tCheckout("areaClear"),
        }}
        linePlaceholder={tCheckout("linePlaceholder")}
        {...(areas ? { areas } : {})}
        defaultValue={
          address
            ? {
                division: address.division ?? "",
                district: address.district ?? "",
                area: address.area,
                line: address.line,
              }
            : {}
        }
        errors={{
          division: message("division"),
          district: message("district"),
          area: message("area"),
          line: message("line"),
        }}
      />
      <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <legend className="float-left me-5 text-body font-medium text-fg-primary">
          {t("labelLegend")}
        </legend>
        {ADDRESS_LABELS.map((l) => (
          <Radio
            key={l}
            name="label"
            value={l}
            defaultChecked={l === (address?.label ?? "home")}
            label={t(`addressLabel.${l}`)}
          />
        ))}
      </fieldset>
      <Checkbox
        name="default"
        defaultChecked={address?.isDefault ?? defaults.isDefault}
        label={t("makeDefault")}
      />
      {state.status === "error" || Object.keys(errors).length ? (
        <Alert variant="error" live>
          {state.status === "error" && !clientErrors ? t("saveError") : tCheckout("formError")}
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        <Button type="submit" loading={pending} disabled={pending}>
          {t("saveAddress")}
        </Button>
        <ButtonLink href={cancelHref} variant="secondary">
          {t("cancel")}
        </ButtonLink>
      </div>
    </form>
  );
}
