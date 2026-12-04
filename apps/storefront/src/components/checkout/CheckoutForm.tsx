"use client";

import {
  AddressFields,
  Alert,
  Button,
  Checkbox,
  formatPrice,
  Input,
  OrderSummary,
  PhoneInput,
  RadioCardGroup,
  type RadioCardOption,
} from "@technova/ui";
import { IconHome, IconLock, IconPackage, IconTruck } from "@technova/ui/icons";
import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link } from "../../i18n/navigation.ts";
import { placeOrder, type PlaceOrderState } from "../../lib/actions/checkout.ts";
import type { CartLineView } from "../../lib/cart-view.ts";
import type { PaymentCode, ShippingChoice } from "../../lib/checkout-data.ts";
import {
  DHAKA_DISTRICT,
  parseCheckout,
  type CheckoutErrors,
  type CheckoutField,
} from "../../lib/checkout.ts";
import { routes } from "../../lib/routes.ts";
import { CartThumb } from "../cart/CartThumb.tsx";

export interface CheckoutFormProps {
  locale: "en" | "bn";
  items: CartLineView[];
  count: number;
  subtotal: number;
  /** Seeded delivery options (fees live from Medusa); undefined if not offered. */
  delivery: { inside: ShippingChoice; outside: ShippingChoice } | undefined;
  pickups: ShippingChoice[];
  /** Showroom address line for the pickup card (from business settings). */
  pickupAddress: string | undefined;
  /**
   * The payment methods per delivery choice (GET /store/carts/:id/payment-methods), default
   * first: cash on delivery or pay at showroom, then any online gateway the client switched on.
   */
  payment: { delivery: PaymentCode[]; pickup: PaymentCode[] };
  /** Whether the client has a terms / privacy page to link to (lib/content.ts). */
  legalPages: { terms: boolean; privacy: boolean };
  /** The shop's VAT line (issue 627); absent when it charges no VAT. */
  vatNote?: string;
  /** A signed-in customer's details and default saved address (#222): starting values only. */
  defaults?: CheckoutDefaults | undefined;
}

export interface CheckoutDefaults {
  name: string;
  phone: string;
  email: string;
  address?: { division: string; district: string; area: string; line: string } | undefined;
}

const FORM_ID = "checkout-form";
const FIELD_ORDER: CheckoutField[] = [
  "name",
  "phone",
  "email",
  "method",
  "division",
  "district",
  "area",
  "line",
  "note",
  "terms",
];
/** AddressFields names its inputs `address.<field>`. */
const ADDRESS_FIELDS: CheckoutField[] = ["division", "district", "area", "line"];

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={`step-${n}`}
      className="flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-5"
    >
      <h2 id={`step-${n}`} className="flex items-center gap-2.5 text-h3 text-fg-primary">
        <span
          aria-hidden
          className="flex size-6 items-center justify-center rounded-full bg-brand-primary text-caption font-semibold text-brand-on-primary"
        >
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * One-page checkout (T-07 198:7688, M08 30:15107; #205-#209): contact, delivery method, address
 * (home delivery only), the payment method the choice allows, note, summary and Place order.
 * Validated in the browser for instant messages and again by the server action.
 */
export function CheckoutForm(p: CheckoutFormProps) {
  const t = useTranslations("checkout");
  const tCart = useTranslations("cart");
  const [state, action, pending] = useActionState<PlaceOrderState, FormData>(placeOrder, {
    status: "idle",
  });
  const [clientErrors, setClientErrors] = useState<CheckoutErrors | null>(null);
  const [method, setMethod] = useState(p.pickups.length && !p.delivery ? p.pickups[0]!.id : "");
  const [district, setDistrict] = useState(p.defaults?.address?.district ?? "");
  /** The shopper's own pick; until then (and with one method) the first offered is used. */
  const [pay, setPay] = useState("");

  // An online gateway (#512): the order is placed after paying on the provider's own page.
  const gatewayUrl = state.status === "redirect" ? state.url : null;
  useEffect(() => {
    if (gatewayUrl) window.location.assign(gatewayUrl);
  }, [gatewayUrl]);
  const busy = pending || !!gatewayUrl;

  const errors = clientErrors ?? (state.status === "invalid" ? state.errors : {});
  const message = (f: CheckoutField) => {
    const e = errors[f];
    if (!e) return undefined;
    if (e === "required") {
      return f === "terms"
        ? t("termsRequired")
        : f === "method"
          ? t("methodRequired")
          : t("required");
    }
    return {
      phone: t("phoneInvalid"),
      email: t("emailInvalid"),
      district: t("districtInvalid"),
      note: t("noteInvalid"),
      method: t("methodRequired"),
    }[f as "phone"];
  };

  const isDelivery = method === "delivery";
  const isPickup = p.pickups.some((o) => o.id === method);
  const fee = isDelivery
    ? district
      ? (district === DHAKA_DISTRICT ? p.delivery!.inside : p.delivery!.outside).amount
      : null
    : isPickup
      ? (p.pickups.find((o) => o.id === method)?.amount ?? 0)
      : null;
  const paymentCodes = isDelivery ? p.payment.delivery : isPickup ? p.payment.pickup : [];
  const paymentCode = paymentCodes.find((c) => c === pay) ?? paymentCodes[0];
  const fees = (amount: number) => (amount ? formatPrice(amount) : t("free"));

  const methods: RadioCardOption[] = [
    ...(p.delivery && p.payment.delivery.length
      ? [
          {
            value: "delivery",
            title: t("homeDelivery"),
            description: `${t("homeDeliveryText")} · ${t("deliveryFees", {
              inside: fees(p.delivery.inside.amount),
              outside: fees(p.delivery.outside.amount),
            })}`,
            icon: <IconTruck size={20} />,
          },
        ]
      : []),
    ...(p.payment.pickup.length
      ? p.pickups.map((o) => ({
          value: o.id,
          title: t("pickup"),
          // One showroom: its address (the option name is the admin's English label and only
          // repeats the title). Several: the names tell them apart.
          description: p.pickups.length === 1 ? p.pickupAddress : o.name,
          meta: fees(o.amount),
          icon: <IconHome size={20} />,
        }))
      : []),
  ];

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const parsed = parseCheckout(fd);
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

  const failure =
    state.status === "stock"
      ? t("stock")
      : state.status === "error"
        ? t("error")
        : state.status === "gateway"
          ? t("gateway")
          : state.status === "empty"
            ? t("empty")
            : Object.keys(errors).length
              ? t("formError")
              : null;
  const total = p.subtotal + (fee ?? 0);
  const place = (className: string) => (
    <Button
      type="submit"
      form={FORM_ID}
      size="lg"
      loading={busy}
      disabled={busy}
      className={className}
    >
      {t("placeOrder")}
    </Button>
  );

  return (
    <form
      id={FORM_ID}
      action={action}
      onSubmit={onSubmit}
      noValidate
      className="grid grid-cols-1 items-start gap-6 pb-24 lg:grid-cols-[1fr_--spacing(96)] lg:pb-0"
    >
      <input type="hidden" name="locale" value={p.locale} />
      <div className="flex flex-col gap-5">
        <Section n={1} title={t("contactTitle")}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              label={t("name")}
              name="name"
              autoComplete="name"
              required
              defaultValue={p.defaults?.name}
              error={message("name")}
            />
            <PhoneInput
              label={t("phone")}
              name="phone"
              required
              defaultValue={p.defaults?.phone}
              error={message("phone")}
            />
            <Input
              className="md:col-span-2"
              label={t("email")}
              name="email"
              type="email"
              autoComplete="email"
              defaultValue={p.defaults?.email}
              helper={t("emailHelp")}
              error={message("email")}
            />
          </div>
        </Section>

        <Section n={2} title={t("deliveryTitle")}>
          <RadioCardGroup
            legend={t("deliveryTitle")}
            hideLegend
            name="method"
            options={methods}
            value={method}
            onChange={(v) => {
              setMethod(v);
              setClientErrors(null);
            }}
            required
          />
          {message("method") ? (
            <p role="alert" className="text-caption text-status-danger-text">
              {message("method")}
            </p>
          ) : null}
        </Section>

        {isDelivery ? (
          <Section n={3} title={t("addressTitle")}>
            <AddressFields
              locale={p.locale}
              labels={{
                division: t("division"),
                district: t("district"),
                area: t("area"),
                line: t("line"),
                choose: t("choose"),
              }}
              linePlaceholder={t("linePlaceholder")}
              {...(p.defaults?.address ? { defaultValue: p.defaults.address } : {})}
              errors={{
                division: message("division"),
                district: message("district"),
                area: message("area"),
                line: message("line"),
              }}
              onChange={(v) => setDistrict(v.district ?? "")}
            />
          </Section>
        ) : null}

        <Section n={isDelivery ? 4 : 3} title={t("paymentTitle")}>
          {paymentCode ? (
            <>
              <RadioCardGroup
                legend={t("paymentTitle")}
                hideLegend
                name="payment"
                value={paymentCode}
                onChange={setPay}
                options={paymentCodes.map((code) => ({
                  value: code,
                  title: t(code),
                  description: t(`${code}Text`),
                  icon:
                    code === "cod" || code === "showroom" ? (
                      <IconPackage size={20} />
                    ) : (
                      <IconLock size={20} />
                    ),
                }))}
              />
              <Alert variant="info">
                {paymentCode === "cod"
                  ? t("codNotice")
                  : paymentCode === "showroom"
                    ? t("showroomNotice")
                    : t("onlineNotice")}
              </Alert>
            </>
          ) : (
            <p className="text-body text-fg-secondary">{t("paymentAfterDelivery")}</p>
          )}
        </Section>

        <Section n={isDelivery ? 5 : 4} title={t("noteTitle")}>
          <Input
            label={t("note")}
            name="note"
            maxLength={500}
            placeholder={t("notePlaceholder")}
            error={message("note")}
          />
        </Section>
      </div>

      <OrderSummary
        className="lg:sticky lg:top-4"
        title={t("yourOrder", { n: p.count })}
        action={
          <Link
            href={routes.cart}
            className="tap-target text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {t("editCart")}
          </Link>
        }
        items={p.items.map((i) => (
          <div key={i.id} className="flex items-center gap-3">
            <CartThumb src={i.thumbnail} className="size-12" />
            <span className="min-w-0 flex-1 text-caption text-fg-primary">
              {i.quantity > 1 ? `${i.quantity} × ` : ""}
              {i.title}
            </span>
            <span className="text-body font-semibold tabular-nums text-fg-primary">
              {formatPrice(i.total)}
            </span>
          </div>
        ))}
        lines={[
          { label: tCart("subtotal", { count: p.count, n: p.count }), amount: p.subtotal },
          fee === null
            ? { label: t("delivery"), display: t("deliveryPending") }
            : fee === 0
              ? { label: t("delivery"), display: t("free") }
              : { label: t("delivery"), amount: fee },
        ]}
        totalLabel={t("totalPayable")}
        total={total}
      >
        <Checkbox
          name="terms"
          aria-invalid={errors.terms ? true : undefined}
          label={t.rich("terms", {
            // New tab: reading the terms must not lose the filled-in form.
            terms: (c) =>
              p.legalPages.terms ? (
                <Link href={routes.terms} target="_blank" rel="noopener" className="underline">
                  {c}
                </Link>
              ) : (
                c
              ),
            privacy: (c) =>
              p.legalPages.privacy ? (
                <Link href={routes.privacy} target="_blank" rel="noopener" className="underline">
                  {c}
                </Link>
              ) : (
                c
              ),
          })}
        />
        {message("terms") ? (
          <p className="text-caption text-status-danger-text">{message("terms")}</p>
        ) : null}
        {failure ? (
          <Alert variant="error" live>
            {failure}
          </Alert>
        ) : null}
        {/* Desktop only (phones use the sticky bar); a wrapper, as the button's inline-flex
            would beat `hidden`. */}
        <div className="hidden lg:block">{place("w-full")}</div>
        {p.vatNote ? (
          <p className="text-center text-caption text-fg-secondary">{p.vatNote}</p>
        ) : null}
        <p className="flex items-center justify-center gap-1.5 text-caption text-fg-muted">
          <IconLock size={16} />
          {t("secure")}
        </p>
      </OrderSummary>

      {/* Phones (M08): amount to pay and Place order stay at the bottom. */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-line-default bg-surface-card px-gutter py-2.5 shadow-sticky lg:hidden">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-caption text-fg-secondary">{t("totalPayable")}</span>
          <span className="text-h4 tabular-nums text-fg-primary">{formatPrice(total)}</span>
        </div>
        {place("shrink-0")}
      </div>
    </form>
  );
}
