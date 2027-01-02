"use client";

import {
  AddressFields,
  Alert,
  Button,
  ButtonLink,
  Checkbox,
  formatNumber,
  formatPrice,
  Input,
  OrderSummary,
  PaymentFailedCard,
  PaymentMethodGroup,
  PhoneInput,
  RadioCardGroup,
  type RadioCardOption,
} from "@technova/ui";
import {
  IconCard,
  IconHeadset,
  IconHome,
  IconLock,
  IconPackage,
  IconSmartphone,
  IconTruck,
} from "@technova/ui/icons";
import type { DiscountLine } from "@technova/clients/discount-lines";
import { paymentFee } from "@technova/clients/payment-fee";
import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { localePath } from "../../i18n/alternates.ts";
import { Link } from "../../i18n/navigation.ts";
import { placeOrder, type PlaceOrderState } from "../../lib/actions/checkout.ts";
import { reloadOnce, safeAction, wasReloaded } from "../../lib/safe-action.ts";
import {
  dropUnsent,
  formDetails,
  keepUnsent,
  openedByReload,
  takeUnsent,
} from "../../lib/unsent-checkout.ts";
import { groupCartLines } from "../../lib/builder/cart-package.ts";
import type { CartLineView } from "../../lib/cart-view.ts";
import type { PaymentCode, PaymentOption, ShippingChoice } from "../../lib/checkout-data.ts";
import {
  answerLost,
  DHAKA_DISTRICT,
  findPlace,
  groupPayments,
  nameError,
  parseCheckout,
  tidyName,
  tooLong,
  type CheckoutErrors,
  type CheckoutField,
} from "../../lib/checkout.ts";
import { routes } from "../../lib/routes.ts";
import { CartThumb } from "../cart/CartThumb.tsx";
import { SummaryPackageRow } from "../cart/SummaryPackageRow.tsx";
import { cartParams } from "../../lib/analytics.ts";
import { track } from "../analytics/track.ts";
import type { SeenPrices } from "../../lib/checkout-price.ts";
import { PriceChanged } from "./PriceChanged.tsx";
import { useAreas } from "./useAreas.ts";

export interface CheckoutFormProps {
  locale: "en" | "bn";
  items: CartLineView[];
  count: number;
  /** Items after any discount: what delivery, the payment rules and the fee are worked out on. */
  subtotal: number;
  /** What promotions took off the items (issue 912), the code typed, and the lines to show. */
  discount?: number;
  coupon?: string | undefined;
  discounts?: DiscountLine[];
  /** Seeded delivery options (fees live from Medusa); undefined if not offered, also one of them. */
  delivery: { inside: ShippingChoice | undefined; outside: ShippingChoice | undefined } | undefined;
  pickups: ShippingChoice[];
  /**
   * The option on the cart and its charge after promotions, which the options' own prices do not
   * know (issue 1814). Absent until an option is on the cart.
   */
  charged?: { option: string; amount: number } | undefined;
  /** Showroom address line for the pickup card (from business settings). */
  pickupAddress: string | undefined;
  /** Opening hours line for the pickup card (from business settings), if published. */
  pickupHours?: string | undefined;
  /** "Need help ordering?" card under the summary (hotline + hours from business settings). */
  help?: { phone: string; hours?: string | undefined } | undefined;
  /**
   * The payment methods per delivery choice (GET /store/carts/:id/payment-methods), default
   * first: cash on delivery or pay at showroom, then any online gateway the client switched on,
   * in Admin → Payments order with the names set there (#494).
   */
  payment: { delivery: PaymentOption[]; pickup: PaymentOption[] };
  /**
   * Whether the client has a terms / refund-policy / privacy page to link to (lib/content.ts).
   * Refund is the warranty page's #refund section (issue 1549). "words": staff unpublished the
   * page, so the customer still agrees to it, without a link that opens a 404 (issue 1981).
   */
  legalPages: Record<"terms" | "refund" | "privacy", boolean | "words">;
  /** The shop's VAT line (issue 627); absent when it charges no VAT. */
  vatNote?: string;
  /** Existing `builder.installationPhone` text for phone-priced package lines (issue 1351). */
  installationPhone?: string;
  /** Band installation amount by package id (issue 592): shown in the summary, never charged. */
  packageInstallations?: Record<string, number>;
  /**
   * Starting values only: a signed-in customer's details and default saved address (#222), or
   * what the cart holds after a refused gateway payment (issue 1115).
   */
  defaults?: CheckoutDefaults | undefined;
  /** Just back from a gateway that said no (F-19 252:45935): no order, the cart is kept. */
  paymentFailed?:
    { code: PaymentCode; amount: number; reason?: "cancelled" | "failed" } | undefined;
  /** Somebody is signed in: details kept over a reload are not shown after that changed. */
  signedIn?: boolean;
}

/** What the gateway told the shop of the payment; most of the time bKash does not say (issue 2267). */
const FAILED_DETAIL = {
  cancelled: "payCancelledDetail",
  failed: "payRefusedDetail",
  unknown: "payFailedDetail",
} as const;

export interface CheckoutDefaults {
  name: string;
  phone: string;
  email: string;
  address?: { division: string; district: string; area: string; line: string } | undefined;
  note?: string;
  /** The delivery choice made before: "delivery" or a store-pickup option id. */
  method?: string;
  /** The method of the refused payment, so "Retry" pays the same way. */
  payment?: PaymentCode;
}

const FORM_ID = "checkout-form";
/** An order that takes longer than this: the shopper is asked to keep the page open. */
const SLOW_MS = 5000;
/** The heading id of step 3 (`Section`), where "Change Payment Method" goes. */
const PAYMENT_STEP = "step-3";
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
  "payment",
  "terms",
];
/** AddressFields names its inputs `address.<field>`. */
const ADDRESS_FIELDS: CheckoutField[] = ["division", "district", "area", "line"];
/** The tile of each method until a logo is uploaded in Admin → Payments (issue 1115). */
const PAYMENT_ICON: Record<PaymentCode, ReactNode> = {
  cod: <IconPackage size={16} />,
  showroom: <IconHome size={16} />,
  sslcommerz: <IconCard size={16} />,
  bkash: <IconSmartphone size={16} />,
  nagad: <IconSmartphone size={16} />,
};
/** The fields inside the first card, which phones can show as a "Deliver to" summary. */
const FIRST_CARD_FIELDS: CheckoutField[] = ["name", "phone", "email", "note", ...ADDRESS_FIELDS];

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={`step-${n}`}
      className="flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-4 md:p-6"
    >
      <h2 id={`step-${n}`} className="flex items-center gap-2.5 text-h3 text-fg-primary">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-primary text-caption font-semibold text-brand-on-primary md:max-lg:size-auto md:max-lg:rounded-none md:max-lg:bg-transparent md:max-lg:text-h3 md:max-lg:text-brand-primary-text"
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
 * The server does not know this page's action any more: the tab is older than the last deploy, and
 * no order was placed. The page loads again with what was filled in (issue 1847).
 */
function reloadWithDetails(form: FormData): boolean {
  // Without storage a reload would lose what was typed: the page stays, with the error text.
  if (keepUnsent(formDetails(form)) && reloadOnce()) return true;
  dropUnsent();
  return false;
}

export function CheckoutForm(p: CheckoutFormProps) {
  // `auto`: the page loaded again by itself, and says so. The shopper's own reload says nothing.
  const [unsent, setUnsent] = useState<{ details: CheckoutDefaults; auto: boolean } | null>(null);
  useEffect(() => {
    const auto = wasReloaded();
    // Deleted here in every case, and used only after a reload: the checkout opened by a link,
    // the address bar or Back never shows what somebody typed before.
    const kept = takeUnsent<CheckoutDefaults>(p.signedIn);
    if (kept && openedByReload()) setUnsent({ details: kept, auto });
    // The shopper loads the page again (issue 2106): what is typed is kept for that moment. The
    // browser does not say where the page goes, so this also runs on the way to another website
    // (lib/unsent-checkout.ts says what remains of that). Not for a page the browser keeps
    // whole for Back, and not while the order is being sent (the way to a payment page).
    const keep = (event: PageTransitionEvent) => {
      const form = document.getElementById(FORM_ID);
      if (event.persisted || !(form instanceof HTMLFormElement)) return;
      if (document.querySelector(`button[form="${FORM_ID}"][aria-busy="true"]`)) return;
      keepUnsent(formDetails(new FormData(form)), p.signedIn);
    };
    window.addEventListener("pagehide", keep);
    return () => window.removeEventListener("pagehide", keep);
    // Whether somebody is signed in does not change while the page is open.
  }, [p.signedIn]);
  return unsent ? (
    <Form
      key="unsent"
      {...p}
      defaults={{ ...p.defaults, ...unsent.details }}
      reloaded={unsent.auto}
      restored
    />
  ) : (
    <Form {...p} />
  );
}

/**
 * One-page checkout (T-07 198:7688, M08 30:15107; #205-#209): contact, delivery method, address
 * (home delivery only), the payment method the choice allows, note, summary and Place order.
 * Validated in the browser for instant messages and again by the server action.
 */
function Form(
  // `restored`: the same visit of the page, shown again with what was typed.
  p: CheckoutFormProps & { reloaded?: boolean; restored?: boolean },
) {
  const t = useTranslations("checkout");
  const tCart = useTranslations("cart");
  const [state, action, pending] = useActionState<PlaceOrderState, FormData>(
    safeAction(
      placeOrder,
      // Without an answer, now or to an earlier press, the order may exist all the same.
      (prev, lost) => ({ status: answerLost(prev) ?? (lost ? "noAnswer" : "error") }),
      reloadWithDetails,
    ),
    {
      status: "idle",
    },
  );
  // Without JavaScript the page is rendered anew with the answer: the fields start with what was
  // typed. With it they never left the screen, so only the first render reads this.
  const [asked] = useState(state.status === "price_changed" ? state.values : null);
  // Later answers bring the address that is on the cart by then: it must not fold the fields the
  // shopper is using (phones).
  const [defaults] = useState<CheckoutDefaults | undefined>(
    asked ? { email: "", ...asked, payment: asked.payment as PaymentCode } : p.defaults,
  );
  // A payment only starts after the shopper agreed: back from it, that still holds. Not when the
  // server has just refused the order for it (without JavaScript the page is rendered anew).
  const [agreed] = useState(
    !!asked ||
      !!p.reloaded ||
      (!!p.paymentFailed && !(state.status === "invalid" && state.errors.terms)),
  );
  const [clientErrors, setClientErrors] = useState<CheckoutErrors | null>(null);
  // Home delivery is chosen from the start when the shop offers it (issue 1283), so its address
  // fields are on screen and nothing opens above the control the shopper uses.
  const deliveryOffered = !!p.delivery && p.payment.delivery.length > 0;
  const [method, setMethod] = useState(() => {
    const before = defaults?.method;
    const offered = before === "delivery" ? !!p.delivery : p.pickups.some((o) => o.id === before);
    return before && offered
      ? before
      : deliveryOffered
        ? "delivery"
        : p.pickups.length && !p.delivery
          ? p.pickups[0]!.id
          : "";
  });
  /** Name checked when the field is left (issue 1283); the submit check is `parseCheckout`. */
  const [nameBad, setNameBad] = useState<"invalid" | "long">();
  // The option card the shopper just chose stays where it was on screen while the address above
  // it closes or opens (issue 1283). The browser checks the radio, and the CSS hides the address,
  // before React hears of it, so the cards' places are read on pointer or key down.
  const cardTops = useRef<Map<string, number> | null>(null);
  const methodInputs = () =>
    Array.from(formRef.current?.querySelectorAll<HTMLInputElement>("input[name='method']") ?? []);
  const noteCardTops = (e: { target: EventTarget }) => {
    // Only a press on a card (not typing in the address under one) can change the method.
    if (
      !(e.target instanceof Element) ||
      !e.target.closest("label")?.querySelector("[name='method']")
    ) {
      return;
    }
    cardTops.current = new Map(methodInputs().map((i) => [i.value, i.getBoundingClientRect().top]));
  };
  useLayoutEffect(() => {
    const before = cardTops.current?.get(method);
    cardTops.current = null;
    const now = methodInputs()
      .find((i) => i.value === method)
      ?.getBoundingClientRect().top;
    if (before !== undefined && now !== undefined && now !== before) {
      window.scrollBy(0, now - before);
    }
  }, [method]);
  const [district, setDistrict] = useState(defaults?.address?.district ?? "");
  const areas = useAreas(p.locale);
  /**
   * M08 (#914): signed-in shoppers with a default saved address start collapsed on phones, and
   * so does anyone back from a refused payment, whose details the cart already holds.
   */
  const saved =
    defaults?.name && defaults.phone && defaults.address
      ? { name: defaults.name, phone: defaults.phone, address: defaults.address }
      : null;
  const [editingAddress, setEditingAddress] = useState(!!asked);
  const formRef = useRef<HTMLFormElement>(null);
  // A method picked before hydration only checks the radio. Copy it once, in
  // this effect rather than a layout effect, so AddressFields still sees the
  // division in the DOM on the same commit (issue 1044).
  useEffect(() => {
    const checked = formRef.current?.querySelector<HTMLInputElement>(
      "input[name='method']:checked",
    );
    if (checked && checked.value !== method) setMethod(checked.value);
    // First render only. `method` here is the value from the server render.
  }, []);
  /** The shopper's own pick; until then (and with one method) the first offered is used. */
  const [pay, setPay] = useState<string>(defaults?.payment ?? "");
  // The failed card goes once the shopper picks another method (issue 2265); step 3 stays where it
  // was on screen while the card above it closes.
  const [payChanged, setPayChanged] = useState(false);
  const payStepTop = useRef<number | null>(null);
  const payStepY = () => document.getElementById(PAYMENT_STEP)?.getBoundingClientRect().top ?? null;
  useLayoutEffect(() => {
    const before = payStepTop.current;
    const now = payStepY();
    payStepTop.current = null;
    if (before !== null && now !== null) window.scrollBy(0, now - before);
  }, [payChanged]);

  // GA4 (issue 552): begin_checkout once per visit of this page; add_shipping_info and
  // add_payment_info when the shopper picks (or places the order with) a delivery method and a
  // payment method, once per distinct choice. Only fixed words go out: "delivery" or "pickup",
  // and the payment method's code.
  const ga = useRef({ shipping: "", payment: "" });
  const gaCart = () => cartParams({ items: p.items, subtotal: p.subtotal, coupon: p.coupon });
  useEffect(() => {
    if (!p.restored) track("begin_checkout", gaCart());
    // Once, on arrival.
  }, []);
  const reportShipping = (m: string) => {
    const tier = m === "delivery" ? "delivery" : p.pickups.some((o) => o.id === m) ? "pickup" : "";
    if (!tier || ga.current.shipping === tier) return;
    ga.current.shipping = tier;
    track("add_shipping_info", { ...gaCart(), shipping_tier: tier });
  };
  const reportPayment = (code: string) => {
    if (!code || ga.current.payment === code) return;
    ga.current.payment = code;
    track("add_payment_info", { ...gaCart(), payment_type: code });
  };

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [pending]);

  const errors = clientErrors ?? (state.status === "invalid" ? state.errors : {});
  // "Terms, Refund & Privacy policies" (Figma 198:7906). A page the client does not have is left
  // out with its wording; with none left the plain sentence stays. New tab: reading a policy must
  // not lose the filled-in form.
  const policyLinks = (
    [
      ["policyTerms", routes.terms, p.legalPages.terms],
      ["policyRefund", `${routes.warranty}#refund`, p.legalPages.refund],
      ["policyPrivacy", routes.privacy, p.legalPages.privacy],
    ] as const
  )
    .filter(([, , exists]) => exists)
    .map(([key, href, exists]) =>
      exists === "words" ? (
        <span key={key}>{t(key)}</span>
      ) : (
        <Link key={key} href={href} target="_blank" rel="noopener" className="underline">
          {t(key)}
        </Link>
      ),
    );
  const [first, second, third] = policyLinks;
  const termsLabel = !first
    ? t.rich("terms", { terms: (c) => c, privacy: (c) => c })
    : t.rich("termsAgree", {
        list: () =>
          !second
            ? first
            : !third
              ? t.rich("policyList2", { a: () => first, b: () => second })
              : t.rich("policyList3", { a: () => first, b: () => second, c: () => third }),
      });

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
    if (e === "long") return t("tooLong", tooLong(f));
    return {
      name: t("nameInvalid"),
      phone: t("phoneInvalid"),
      email: t("emailInvalid"),
      district: t("districtInvalid"),
      note: t("noteInvalid"),
      method: t("methodRequired"),
      payment: t("paymentUnavailable"),
    }[f as "name"];
  };

  const isDelivery = method === "delivery";
  const isPickup = p.pickups.some((o) => o.id === method);
  // The summary card stands in for the first card's fields on phones. Never while one of those
  // fields has a message (the browser's or the server's), which would be hidden with it, and not
  // for store pickup, where nothing is delivered.
  const collapsed =
    !!saved && !editingAddress && !isPickup && !FIRST_CARD_FIELDS.some((f) => errors[f]);

  // In the first HTML whenever Home delivery is offered, so a division picked before hydration
  // is in the DOM (issue 1044). Shown only while that radio is checked (globals.css), so a
  // switch to pickup and back keeps what was typed; the server ignores it for pickup.
  const addressPanel = (
    <div
      data-testid="checkout-address"
      className={`checkout-address rounded-lg border border-line-default p-4${collapsed ? " max-md:hidden" : ""}`}
    >
      <AddressFields
        locale={p.locale}
        labels={{
          division: t("division"),
          district: t("district"),
          area: t("area"),
          line: t("line"),
          choose: t("choose"),
          areaHint: t("areaHint"),
          areaUse: (text) => t("areaUse", { text }),
          areaResults: (count) => t("areaResults", { count, n: formatNumber(count) }),
          areaClear: t("areaClear"),
        }}
        linePlaceholder={t("linePlaceholder")}
        {...(areas ? { areas } : {})}
        tabletDense
        {...(defaults?.address ? { defaultValue: defaults.address } : {})}
        errors={{
          division: message("division"),
          district: message("district"),
          area: message("area"),
          line: message("line"),
        }}
        onChange={(v) => setDistrict(v.district ?? "")}
      />
    </div>
  );

  const failureRef = useRef<HTMLDivElement>(null);
  const showFailure = () => failureRef.current?.scrollIntoView({ block: "nearest" });
  // Focus the first field with a message once it is on screen (the card above may just have
  // opened, so this cannot happen in the submit handler).
  const focusFirst = (found: CheckoutErrors) => {
    const first = FIELD_ORDER.find((f) => found[f]);
    if (!first) return;
    const name = ADDRESS_FIELDS.includes(first) ? `address.${first}` : first;
    formRef.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
    // Its message is under the box: a box at the edge of the screen has focus, and nothing to read.
    if (first === "terms") showFailure();
  };
  useEffect(() => {
    if (clientErrors) focusFirst(clientErrors);
  }, [clientErrors]);
  // The server's answer too: its message is in the summary, far from "Retry Payment" and, on
  // phones, from the sticky button (issue 2265).
  useEffect(() => {
    if (state.status === "invalid") focusFirst(state.errors);
    else showFailure();
  }, [state]);
  const zone = district === DHAKA_DISTRICT ? p.delivery?.inside : p.delivery?.outside;
  const zoneOff = isDelivery && !!district && !zone;
  /** What an option costs: the cart's own charge for it when that is known. */
  const chargeOf = (o: ShippingChoice) =>
    (state.status === "price_changed" ? state.charges[o.id] : undefined) ??
    (p.charged?.option === o.id ? p.charged.amount : o.amount);
  const option = isDelivery
    ? district
      ? zone
      : undefined
    : p.pickups.find((o) => o.id === method);
  const fee = option ? chargeOf(option) : null;
  // A method limited to some districts (Admin → Payments, #494) shows once the shopper's district
  // is one of them; before a district is picked it is listed. Placing the order checks again.
  const paymentOptions = isDelivery
    ? p.payment.delivery.filter(
        (o) => !district || !o.districts.length || o.districts.includes(district),
      )
    : isPickup
      ? p.payment.pickup
      : [];
  const paymentCode = (paymentOptions.find((o) => o.code === pay) ?? paymentOptions[0])?.code;
  const fees = (amount: number) => (amount ? formatPrice(amount) : t("free"));

  const methods: RadioCardOption[] = [
    ...(p.delivery && p.payment.delivery.length
      ? [
          {
            value: "delivery",
            title: t("homeDelivery"),
            description:
              p.delivery.inside && p.delivery.outside
                ? `${t("homeDeliveryText")} · ${t("deliveryFees", {
                    inside: fees(chargeOf(p.delivery.inside)),
                    outside: fees(chargeOf(p.delivery.outside)),
                  })}`
                : t("homeDeliveryText"),
            icon: <IconTruck size={22} />,
            panel: addressPanel,
          },
        ]
      : []),
    ...(p.payment.pickup.length
      ? p.pickups.map((o) => ({
          value: o.id,
          title: t("pickup"),
          // One showroom: its address (the option name is the admin's English label and only
          // repeats the title). Several: the names tell them apart.
          description:
            p.pickups.length === 1 ? (
              <>
                {p.pickupAddress}
                {p.pickupHours ? (
                  <span className="block">{t("pickupHours", { hours: p.pickupHours })}</span>
                ) : null}
              </>
            ) : (
              o.name
            ),
          meta:
            chargeOf(o) === 0 ? (
              <span className="font-semibold text-status-success-text">{t("free")}</span>
            ) : (
              formatPrice(chargeOf(o))
            ),
          icon: <IconHome size={22} />,
        }))
      : []),
  ];

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    const parsed = parseCheckout(fd);
    if (!parsed.ok) {
      setClientErrors(parsed.errors);
      // Once opened by a message, the first card stays open while the shopper corrects it.
      if (FIRST_CARD_FIELDS.some((f) => parsed.errors[f])) setEditingAddress(true);
      return;
    }
    setClientErrors(null);
    // Defaults the shopper kept count as chosen when the order is placed.
    reportShipping(method);
    if (paymentCode) reportPayment(paymentCode);
    startTransition(() => action(fd));
  };

  const failure =
    state.status === "stock"
      ? state.products.length
        ? t("stockNamed", { products: state.products.join(", ") })
        : t("stock")
      : state.status === "pickupOff"
        ? t("pickupOff")
        : state.status === "zoneOff" && isDelivery && state.district === district && !zoneOff
          ? t("zoneOff")
          : state.status === "error"
            ? t("error")
            : state.status === "unavailable"
              ? t("unavailable", { products: state.products.join(", ") })
              : state.status === "tryAgain" ||
                  state.status === "noAnswer" ||
                  state.status === "couponWait" ||
                  state.status === "unsure" ||
                  state.status === "unfinished"
                ? t(state.status)
                : state.status === "gateway"
                  ? t("gateway")
                  : state.status === "empty"
                    ? t("empty")
                    : Object.keys(errors).length
                      ? t("formError")
                      : null;
  // The online-payment fee (issue 494) of the chosen method, on items + delivery, as the backend
  // charges it when the payment starts (same formula, `@technova/clients/payment-fee`). Free
  // delivery is already in `fee`, decided before the payment fee. Cash on delivery and pay at
  // showroom carry none.
  const feePercent = paymentOptions.find((o) => o.code === paymentCode)?.feePercent ?? 0;
  // The last notice, while the shopper keeps the choices it was about: its figures are the page's.
  const shown =
    state.status === "price_changed" &&
    state.shown.option === option?.id &&
    state.shown.payment === paymentCode
      ? state.shown
      : null;
  const subtotal = shown?.items_total ?? p.subtotal;
  const payFee = paymentFee(subtotal + (fee ?? 0), feePercent);
  const total = shown?.total ?? subtotal + (fee ?? 0) + payFee;
  const discount = p.discount ?? 0;
  /** What is on screen, sent with the order: the shopper is asked before paying anything else. */
  const seen: SeenPrices = {
    ...(shown ?? {
      items_total: subtotal,
      lines: Object.fromEntries(p.items.map((i) => [i.id, i.unitPrice])),
      option: option?.id ?? null,
      delivery: fee,
      payment: paymentCode ?? null,
      total,
    }),
    installations: p.packageInstallations ?? {},
  };
  // Not beside the price question, which has its own button.
  const failed = payChanged || state.status === "price_changed" ? undefined : p.paymentFailed;
  // "Retry" only while it pays the same way: a method no longer offered here is not replaced.
  const canRetry = !!failed && paymentCode === failed.code;
  const EditCart = p.paymentFailed ? "a" : Link;
  const place = (className: string) => (
    <Button
      type="submit"
      form={FORM_ID}
      // One main button: "Retry Payment" does the same while it is there.
      variant={canRetry ? "secondary" : "accent"}
      size="lg"
      loading={pending}
      disabled={pending}
      className={className}
    >
      {t("placeOrder")}
    </Button>
  );

  return (
    <form
      id={FORM_ID}
      ref={formRef}
      action={action}
      onSubmit={onSubmit}
      noValidate
      className="grid grid-cols-1 items-start gap-6 pb-24 md:pb-0 lg:grid-cols-[1fr_--spacing(100)]"
    >
      <input type="hidden" name="locale" value={p.locale} />
      <input type="hidden" name="seen" value={JSON.stringify(seen)} />
      {state.status === "price_changed" ? (
        <PriceChanged changes={state.changes} total={total} busy={pending} />
      ) : null}
      {/* Both buttons act on this form: "Retry" places the order with the method chosen in
          step 3 (the refused one until the shopper picks another), "Change" goes to that step. */}
      {failed ? (
        <div className="col-span-full">
          <PaymentFailedCard
            title={t(failed.reason === "cancelled" ? "payCancelledTitle" : "payFailedTitle")}
            actions={
              <>
                {canRetry ? (
                  <Button
                    type="submit"
                    variant="accent"
                    size="lg"
                    loading={pending}
                    disabled={pending}
                  >
                    {t("payRetry")}
                  </Button>
                ) : null}
                <ButtonLink href={`#${PAYMENT_STEP}`} variant="secondary" size="lg">
                  {t("payChange")}
                </ButtonLink>
              </>
            }
          >
            {t(FAILED_DETAIL[failed.reason ?? "unknown"], {
              // Not beside another total: the cart or the delivery changed since (issue 2267).
              amount: failed.amount === total ? formatPrice(failed.amount) : "none",
              method:
                [...p.payment.delivery, ...p.payment.pickup].find((o) => o.code === failed.code)
                  ?.name ?? t(failed.code),
            })}{" "}
            {t("payFailed")}
          </PaymentFailedCard>
        </div>
      ) : null}
      <div className="flex flex-col gap-4">
        {saved && collapsed ? (
          <div
            data-testid="deliver-to-card"
            className="flex items-start justify-between gap-3 rounded-card border border-line-default bg-surface-card p-4 md:hidden"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere">
              <span className="text-caption font-semibold text-fg-secondary">{t("deliverTo")}</span>
              <span className="text-body font-semibold text-fg-primary">
                {saved.name} · {saved.phone}
              </span>
              <span className="text-caption text-fg-secondary">
                {[
                  saved.address.line,
                  areas?.(saved.address.district).find((o) => o.value === saved.address.area)
                    ?.label ?? saved.address.area,
                  findPlace(saved.address.division, saved.address.district)?.district[p.locale],
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setEditingAddress(true)}
              className="tap-target shrink-0 text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {t("change")}
            </button>
          </div>
        ) : null}
        <div className={collapsed ? "max-md:hidden" : undefined}>
          <Section n={1} title={t("contactTitle")}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Input
                label={t("name")}
                name="name"
                autoComplete="name"
                required
                tabletDense
                defaultValue={defaults?.name}
                error={
                  message("name") ??
                  (nameBad === "long"
                    ? t("tooLong", tooLong("name"))
                    : nameBad
                      ? t("nameInvalid")
                      : undefined)
                }
                onChange={(e) => {
                  if (nameBad && !nameError(tidyName(e.currentTarget.value))) setNameBad(undefined);
                }}
                onBlur={(e) => {
                  const el = e.currentTarget;
                  const name = tidyName(el.value);
                  if (name !== el.value) el.value = name;
                  const bad = nameError(name);
                  setNameBad(bad === "required" ? undefined : bad);
                }}
              />
              <PhoneInput
                label={t("phone")}
                name="phone"
                required
                tabletDense
                defaultValue={defaults?.phone}
                helper={t("phoneHelp")}
                invalidMessage={t("phoneInvalid")}
                error={message("phone")}
              />
              <Input
                label={t("email")}
                name="email"
                type="email"
                autoComplete="email"
                defaultValue={defaults?.email}
                helper={t("emailHelp")}
                tabletDense
                error={message("email")}
              />
              <Input
                label={t("note")}
                name="note"
                maxLength={500}
                placeholder={t("notePlaceholder")}
                defaultValue={defaults?.note}
                tabletDense
                error={message("note")}
              />
            </div>
          </Section>
        </div>

        <Section n={2} title={t("deliveryTitle")}>
          <div onPointerDownCapture={noteCardTops} onKeyDownCapture={noteCardTops}>
            <RadioCardGroup
              legend={t("deliveryTitle")}
              hideLegend
              name="method"
              options={methods}
              value={method}
              onChange={(v) => {
                setMethod(v);
                setClientErrors(null);
                reportShipping(v);
              }}
              required
            />
          </div>
          {zoneOff || !methods.length ? (
            <Alert variant="error" live>
              {t(zoneOff ? "zoneOff" : "noMethods")}
            </Alert>
          ) : null}
          {message("method") ? (
            <p role="alert" className="text-caption text-status-danger-text">
              {message("method")}
            </p>
          ) : null}
        </Section>

        <Section n={3} title={t("paymentTitle")}>
          {message("payment") ? (
            <p role="alert" className="text-caption text-status-danger-text">
              {message("payment")}
            </p>
          ) : null}
          {paymentCode ? (
            <>
              <fieldset className="flex min-w-0 flex-col gap-3.5 md:max-lg:flex-row md:max-lg:gap-2.5 lg:gap-4">
                <legend className="sr-only">{t("paymentTitle")}</legend>
                {groupPayments(paymentOptions).map(({ group, options }) => (
                  <PaymentMethodGroup
                    key={group}
                    legend={t(`paymentGroup.${group}`)}
                    hint={t(`paymentGroupHint.${group}`)}
                    name="payment"
                    value={paymentCode}
                    onChange={(code) => {
                      if (failed) {
                        payStepTop.current = payStepY();
                        setPayChanged(true);
                      }
                      setPay(code);
                      reportPayment(code);
                    }}
                    options={options.map(({ code, name, logo }) => ({
                      value: code,
                      title: name,
                      description: t(`${code}Text`),
                      icon: PAYMENT_ICON[code],
                      logo,
                    }))}
                  />
                ))}
              </fieldset>
              <Alert variant="info">
                {paymentCode === "cod"
                  ? t("codNotice")
                  : paymentCode === "showroom"
                    ? t("showroomNotice")
                    : t("onlineNotice")}
              </Alert>
            </>
          ) : (
            <p className="text-body text-fg-secondary">
              {isDelivery && district ? t("paymentNoneHere") : t("paymentAfterDelivery")}
            </p>
          )}
        </Section>
      </div>

      <div className="flex flex-col gap-4 lg:sticky lg:top-4">
        <OrderSummary
          title={t("yourOrder", { n: p.count })}
          action={
            // After a failed payment a full page load: Back then asks the server again, instead of
            // showing the failed card once more from the router's memory (issue 2265).
            <EditCart
              href={p.paymentFailed ? localePath(routes.cart, p.locale) : routes.cart}
              className="tap-target text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {t("editCart")}
            </EditCart>
          }
          items={groupCartLines(p.items).map((entry) => {
            if (entry.kind === "package") {
              const label = p.locale === "bn" ? entry.label.bn || entry.label.en : entry.label.en;
              return (
                <SummaryPackageRow
                  key={entry.id}
                  group={entry}
                  text={tCart("packageSummaryLine", {
                    label,
                    count: entry.count,
                    n: String(entry.count),
                  })}
                  installationPhone={p.installationPhone}
                  installation={
                    p.packageInstallations?.[entry.id]
                      ? {
                          amount: p.packageInstallations[entry.id]!,
                          label: tCart("packageInstallation"),
                          note: tCart("packageInstallationNote"),
                          withLabel: tCart("packageWithInstallation"),
                        }
                      : undefined
                  }
                  showBadge
                />
              );
            }
            const i = entry.line;
            return (
              <div key={i.id} className="flex items-center gap-3 large-text:flex-wrap">
                <div className="relative shrink-0">
                  <CartThumb src={i.thumbnail} size={52} />
                  <span
                    data-testid="summary-quantity"
                    className="absolute -top-1.5 -right-1.5 flex h-5 large-text:h-auto min-w-5 items-center justify-center rounded-full bg-brand-primary px-1 text-micro text-brand-on-primary tabular-nums"
                  >
                    {i.perMetre ? `${i.quantity} ${tCart("metreUnit")}` : `×${i.quantity}`}
                  </span>
                </div>
                <span className="min-w-0 flex-1 text-caption text-fg-primary large-text:basis-2/3">
                  {i.title}
                </span>
                <span className="text-body font-semibold text-fg-primary tabular-nums large-text:ms-auto">
                  {formatPrice(i.total)}
                </span>
              </div>
            );
          })}
          lines={[
            {
              label: tCart("subtotal", { count: p.count, n: p.count }),
              amount: subtotal + discount,
            },
            ...(p.discounts ?? []).map(({ code, amount }) => ({
              label: code ? t("couponLine", { code }) : t("discount"),
              amount: -amount,
            })),
            fee === null
              ? {
                  label: t("delivery"),
                  display:
                    isDelivery && !zoneOff ? t("deliveryAfterDistrict") : t("deliveryPending"),
                }
              : fee === 0
                ? {
                    label: t("delivery"),
                    display: (
                      <span className="font-semibold text-status-success-text">{t("free")}</span>
                    ),
                  }
                : { label: t("delivery"), amount: fee },
            ...(payFee > 0
              ? [{ label: t("paymentFee", { percent: feePercent }), amount: payFee }]
              : []),
          ]}
          totalLabel={t("totalPayable")}
          total={total}
        >
          <Checkbox
            name="terms"
            defaultChecked={agreed}
            aria-invalid={errors.terms ? true : undefined}
            label={termsLabel}
          />
          {message("terms") ? (
            <p className="text-caption text-status-danger-text">{message("terms")}</p>
          ) : null}
          {failure ? (
            <div ref={failureRef} className="scroll-mb-4">
              <Alert variant="error" live>
                {failure}
                {(state.status === "unsure" || state.status === "unfinished") && p.help?.phone ? (
                  <>
                    {" "}
                    <a
                      href={`tel:${p.help.phone.replace(/[^\d+]/g, "")}`}
                      className="font-semibold whitespace-nowrap underline"
                    >
                      {p.help.phone}
                    </a>
                  </>
                ) : null}
              </Alert>
            </div>
          ) : p.reloaded ? (
            <Alert variant="info" live>
              {t("reloaded")}
            </Alert>
          ) : null}
          {/* Phones: above the sticky bar, where the pressed button is. */}
          <div
            role="status"
            className="empty:sr-only max-md:fixed max-md:inset-x-gutter max-md:bottom-24 max-md:z-30"
          >
            {slow ? <Alert variant="info">{t("slow")}</Alert> : null}
          </div>
          {/* Desktop and tablet (TT-04 full-width bottom CTA); phones use the 84 px sticky bar. */}
          <div className="hidden md:block">{place("w-full")}</div>
          {p.vatNote ? (
            <p className="text-center text-caption text-fg-secondary">{p.vatNote}</p>
          ) : null}
          <p className="flex items-center justify-center gap-1.5 text-caption text-fg-muted">
            <IconLock size={16} />
            {t("secure")}
          </p>
        </OrderSummary>

        {p.help?.phone ? (
          <div
            data-testid="checkout-help-card"
            className="flex min-h-17.5 items-center gap-3 rounded-card border border-line-default bg-surface-card p-4"
          >
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-primary-soft text-brand-primary-text"
            >
              <IconHeadset size={22} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-semibold text-fg-primary">{t("helpTitle")}</span>
              <div className="flex flex-wrap items-center gap-x-2 text-caption text-fg-secondary">
                <a
                  href={`tel:${p.help.phone.replace(/[^\d+]/g, "")}`}
                  className="tap-target font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {p.help.phone}
                </a>
                {p.help.hours ? <span>· {p.help.hours}</span> : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Phones (M08, #914): 84 px sticky bar with full-width Place Order CTA (no bar on tablet+). */}
      <div
        data-checkout-sticky=""
        className="fixed inset-x-0 bottom-0 z-30 flex min-h-21 items-center gap-3 border-t border-line-default bg-surface-card px-gutter large-text:py-2 shadow-sticky md:hidden"
      >
        <div className="flex shrink-0 flex-col">
          <span className="text-caption text-fg-secondary">{t("totalPayable")}</span>
          <span className="text-h4 tabular-nums text-fg-primary">{formatPrice(total)}</span>
        </div>
        {place("min-w-0 flex-1")}
      </div>
    </form>
  );
}
