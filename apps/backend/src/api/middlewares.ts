import {
  authenticate,
  defineMiddlewares,
  validateAndTransformBody,
} from "@medusajs/framework/http";
import { UpdateAlertBody } from "./admin/demand/alerts/[id]/route";
import { StockThresholdBody } from "./admin/products/[id]/stock-threshold/route";
import { UpdateRequestBody } from "./admin/demand/requests/[id]/route";
import { UpdateTicketBody } from "./admin/demand/tickets/[id]/route";
import { UpdateLeadBody } from "./admin/demand/leads/[id]/route";
import { AnswerQuestionBody } from "./admin/questions/[id]/route";
import { StopEmailsBody } from "./admin/email-opt-outs/route";
import { BlockReviewAuthorBody } from "./admin/review-blocks/route";
import { ModerateReviewBody } from "./admin/reviews/[id]/route";
import { BulkApproveReviewsBody } from "./admin/reviews/bulk/approve/route";
import { CreateBrandBody, UpdateBrandBody } from "./admin/brands/validators";
import { CreateFilterPageBody, UpdateFilterPageBody } from "./admin/filter-pages/validators";
import { AttachMediaBody } from "./admin/media/attach/route";
import { SetProductDocumentsBody } from "./admin/products/[id]/documents/route";
import { UpdateMediaBody } from "./admin/media/[id]/route";
import { UploadMediaBody } from "./admin/media/route";
import { UploadThemeLogoBody } from "./admin/theme/logo/route";
import { UploadPaymentLogoBody } from "./admin/settings/payments/logo/route";
import { FlagBody, ResolveBody } from "../lib/product-checks";
import { QuoteBody } from "../lib/builder/quote";
import { ShareBody } from "../lib/builder/share";
import {
  anyBuilderOn,
  builderOn,
  EvaluateBody,
  packageBuilderOn,
  QuickQuoteBody,
  QuickQuotesBody,
  securityBuilderOn,
} from "../lib/builder/validators";
import {
  SecurityEvaluateBody,
  SecurityQuoteBody,
  SecurityShareBody,
} from "../lib/builder/security";
import { requireThemeFlag } from "../lib/theme-flags";
import {
  AddPackageBody,
  keepLineMetadata,
  packageLineGuard,
  stripPackageMetadata,
} from "../lib/builder/cart-package";
import { DismissBody } from "./admin/redirects/not-found/route";
import { NotFoundBody } from "./store/not-found/route";
import { CreateComparisonBody, UpdateComparisonBody } from "./admin/comparisons/validators";
import { ImportRedirectsBody } from "./admin/redirects/import/route";
import { CreateRedirectBody } from "./admin/redirects/route";
import { UpdateCategoryFacetBody } from "./admin/categories/[id]/attributes/route";
import { MoveCategoryBody } from "./admin/categories/[id]/move/route";
import { SetProductAttributesBody } from "./admin/products/[id]/attributes/route";
import { UpdateAttributeBody } from "./admin/attributes/[id]/route";
import { SpecImportBody } from "./admin/spec-import/route";
import { CreateStaffInviteBody } from "./admin/staff/invites/route";
import { DuplicateRoleBody } from "./admin/roles/[key]/duplicate/route";
import { RoleMfaBody } from "./admin/roles/[key]/mfa/route";
import { RolePermissionsBody } from "./admin/roles/[key]/permissions/route";
import { AssignRoleBody } from "./admin/users/[id]/role/route";
import { SupportAccessBody } from "./admin/users/[id]/support-access/route";
import { EraseCustomerBody } from "./admin/customers/[id]/erase/route";
import { EraseOrderBody } from "./admin/orders/[id]/erase/route";
import { SetCostBody } from "./admin/variants/[id]/cost/route";
import { SetFlashDealBody } from "./admin/price-lists/[id]/flash-deal/route";
import { FillCampaignBody } from "./admin/price-lists/[id]/campaign/route";
import { CampaignPreviewBody } from "./admin/price-campaigns/preview/route";
import { SetPriceInfoBody } from "./admin/variants/[id]/pricing/route";
import { SetQuantityPricesBody } from "./admin/variants/[id]/quantity-prices/route";
import { SetShopPriceBody } from "./admin/variants/[id]/shop-price/route";
import { SetSaleUnitBody } from "./admin/variants/[id]/sale-unit/route";
import { SetSaleBody } from "./admin/variants/[id]/sale/route";
import { UpdateConnectorBody } from "./admin/integrations/[slug]/route";
import { CodCallBody } from "./admin/orders/[id]/cod-call/route";
import { OrderTrackingBody } from "./admin/orders/[id]/tracking/route";
import { StaffNoteBody } from "./admin/orders/[id]/notes/route";
import { NotChargedBody } from "./admin/returns/[id]/not-charged/route";
import { NotComingBody } from "./admin/returns/[id]/not-coming/route";
import { ReturnNoticeBody } from "./admin/returns/[id]/notice/route";
import { CourierBookingBody } from "./admin/orders/[id]/fulfillments/[fulfillment_id]/courier-booking/route";
import { CourierCancelBody } from "./admin/orders/[id]/fulfillments/[fulfillment_id]/courier-booking/cancel/route";
import { NotArrivedBody } from "./admin/orders/[id]/fulfillments/[fulfillment_id]/not-arrived/route";
import { ParcelEventBody } from "./admin/orders/[id]/fulfillments/[fulfillment_id]/events/route";
import { CourierBulkBody } from "./admin/courier-bookings/route";
import { categoryHandleGuard, productHandleGuard } from "../lib/category-handle";
import {
  categoryVersionOnRead,
  categoryWrite,
  refreshShopAfterCategory,
} from "../lib/category-write";
import { CALLBACK_RATE_LIMITS, hideCallbackQuery } from "../lib/courier-api/webhook";
import { OrderLookupBody } from "./store/orders/lookup/route";
import { PlacedOrderBody, placedInput } from "./store/orders/placed/route";
import { CancelOrderBody } from "./store/orders/[id]/cancel/route";
import { ReturnRequestBody } from "./store/orders/[id]/return-request/route";
import { StoreAddWishlist } from "./store/customers/me/wishlist/route";
import {
  AcceptQuotationBody,
  QuotePackageBody,
  SavePackageBody,
  UpdatePackageBody,
} from "../lib/builder/account";
import { CancelQuotationBody, CreateQuotationBody } from "../lib/quotation-staff";
import { StoreWatchWishlistPrice } from "./store/customers/me/wishlist/[variant_id]/price-alert/route";
import { ReceiveCodCashBody } from "./admin/cod-cash/validators";
import { AdvanceBody } from "./admin/orders/[id]/advance/route";
import { CashCollectedBody } from "./admin/orders/[id]/cash-collected/route";
import { GiveUpDeliveryBody } from "./admin/orders/[id]/give-up-delivery/route";
import { LateCashBody } from "./admin/orders/[id]/late-cash/route";
import { DraftPaymentMethodBody } from "./admin/draft-orders/[id]/payment-method/route";
import { ApplyStockCountBody, PreviewStockCountBody } from "./admin/stock-count/validators";
import { z } from "@medusajs/framework/zod";
import { bookCapturesAround } from "../lib/capture-cash";
import { chargeArrivedAfter } from "../lib/return-arrived";
import { refuseBeforeDelivery, refuseOtherAmount } from "../lib/cash-advance";
import { keepCashOpenAfter, refuseMoreThanCollected } from "../lib/cash-payment";
import { isOwnDelivery } from "../lib/couriers";
import { limitAddressTexts } from "../lib/address-limits";
import { unlinkedText } from "../lib/email/typed-text";
import { parcelTextProblem, type ParcelLabel } from "../lib/parcel-links";
import { storeNameGuard } from "../lib/shop-text-guard";
import { refuseMoneyOnDraft } from "../lib/draft-payment";
import { holdOrderMetadataLock } from "../lib/order-metadata";
import { refuseQueuePackOfRefunded } from "../lib/order-queue";
import { customerFacingAnswers, stripPrivateOrderMetadata } from "../lib/order-privacy";
import { lookupInput, TRACKING_NUMBER, TRACKING_NUMBER_MIN } from "../lib/order-tracking";
import { addOrderToken, ownOrderOnly } from "../lib/order-access";
import { freeCartOfDeadLinks } from "../lib/unfinished-orders";
import {
  dropServerParcelKeys,
  holdOrderLock,
  nextOrderStep,
  orderInBody,
  orderInPath,
  orderOfPayment,
  orderOfPaymentCollection,
  orderOfClaim,
  orderOfExchange,
  orderOfReturn,
  refuseCancelWhileBooking,
  refuseOpenChange,
  refuseUnnumbered,
  marksPacked,
  marksPickupReady,
  refuseUnusedOrderRoute,
  refuseWhileBooking,
  requireSessionOfOrder,
  stepOfOpenChange,
} from "../lib/order-route-guards";
import { holdPhotoLock } from "../lib/product-photo-lock";
import { checkProductBrand, checkProductStaleWrite } from "../lib/product-stale-write";
import { countAgainWithOwnItems } from "../lib/count-again";
import { checkStockEdit } from "../lib/stock-edit-check";
import { holdStockLock } from "../lib/stock-lock-middleware";
import { packFromReservedLocation } from "../lib/packing-location";
import { cartMetadataAllowlist } from "../lib/cart-metadata";
import { STOCK_SHORT, STOCK_SHORT_SOLVED, USE_RESERVED } from "../lib/stock-short";
import { requireDeliveryPrice } from "../lib/delivery-prices";
import { revalidateSettingsAfterWrite } from "../lib/settings/revalidate-on-write";
import {
  cartIdOwnerGuard,
  cartOwnerGuard,
  collectionOwnerGuard,
  markCartCancelPayment,
  markCartComplete,
  markCartCustomer,
  markCartQuestion,
  markCartRead,
  markCartRenew,
  collectionHoldsMoney,
  refuseCart,
} from "../lib/cart-owner";
import { cartPriceGuard, CartPricesBody, priceRefusalStatus } from "../lib/cart-price";
import { ApplyCouponBody, coreCartPromotionsClosed, dropPromoCodes } from "../lib/coupon";
import { promotionMarginGuard, promotionRulesMarginGuard } from "../lib/promotion-margin-guard";
import {
  importMarginGuard,
  newPriceListMarginGuard,
  priceListMarginGuard,
  priceListPricesMarginGuard,
  priceListProductsWrite,
  productBatchMarginGuard,
  productMarginGuard,
  takeMarginReason,
  variantBatchMarginGuard,
  variantPriceMarginGuard,
} from "../lib/price-margin-routes";
import {
  deliveryPriceTyped,
  draftAmountsGuard,
  newOrderPrices,
  orderPricesConfirm,
  orderPriceTyped,
} from "../lib/order-price-guard";
import {
  campaignPromotionsWrite,
  campaignWrite,
  priceListVersionOnRead,
  promotionVersionOnRead,
  promotionWrite,
  takeExpectedVersion,
} from "../lib/record-version";
import { ActivatePromotionBody } from "./admin/promotions/[id]/activate/route";
import { refuseClashingPromotion, refuseSecondDeliveryCode } from "../lib/delivery-promotions";
import { refuseDeadPromotion } from "../lib/promotion-settings";
import { refuseTwoDeliveryDiscounts } from "../lib/draft-delivery-discounts";
import { COUPON_USES } from "../lib/draft-coupon-uses";
import { normalEmailBody } from "../lib/normal-email";
import { addGuestCustomer } from "../lib/guest-customer";
import {
  assertDraftOrderStock,
  assertStockBeforePayment,
  stockBusyStatus,
} from "../lib/cart-stock";
import { hidePickupOptions, pickupShippingGuard, showroomSessionGuard } from "../lib/store-pickup";
import { StoreContactMessage } from "./store/contact/validators";
import { StoreBuilderLead } from "../lib/builder-lead";
import {
  StoreCreateAlert,
  StoreCreatePriceAlert,
  StoreCreateRequest,
} from "./store/demand/validators";
import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { auditCoreWrites } from "../lib/audit/core-writes";
import { bindAuditActor } from "../lib/audit/actor";
import {
  adminAccountEmailGuard,
  adminPhonepassPhoneGuard,
  customerPhoneGuard,
  identifierKey,
  LoginBody,
  RegisterBody,
  ResetBody,
  resolveLoginIdentifier,
  tokenFromBody,
  UpdateBody,
} from "../lib/phonepass";
import { normaliseCustomerPhoneBody, normalisePhoneSearch } from "../lib/customer-phone";
import { refuseGoogleSelfCreate } from "../lib/google-customer";
import {
  ChangeEmailBody,
  ChangePasswordBody,
  ConfirmEmailBody,
  RecoverEmailBody,
} from "../lib/customer-credentials";
import { RequestEmailConfirmationBody } from "../lib/email-confirmation";
import { EmailOptOutBody, EmailPreferenceBody } from "../lib/email-opt-out";
import { refuseRevokedRefresh, rejectRevokedCustomerSession } from "../lib/session-revocation";
import { staffLoginLockout } from "../lib/staff/login-lockout";
import { staffPasswordRules, staffResetRequested } from "../lib/staff/password-policy";
import { staffSessionRevocation } from "../lib/staff/session-revocation";
import { staffSessions } from "../lib/staff/sessions";
import { authenticatorName } from "../lib/staff/authenticator-name";
import { staffRegisterLimit } from "../lib/staff/invite-limit";
import { hideInviteToken } from "../lib/staff/invite-link";
import { inviteWriteGuard } from "../lib/staff/invite-write-guard";
import { staffTwoFactorLog } from "../lib/staff/sign-in-log";
import { noNewRecoveryCodes, oldRecoveryCodesOut } from "../lib/staff/two-factor";
import {
  attachLoginPhone,
  finishAfterReset,
  finishResetAtSignIn,
  loginPhoneOf,
} from "../lib/customer-credentials";
import { GoogleCustomerBody } from "./store/customers/google/route";
import { DeletionRequestBody } from "./store/customers/me/deletion-request/route";
import { ConnectBody as GoogleConnectBody } from "./store/customers/me/google/connect/route";
import { ConnectGrantBody } from "./store/customers/me/google/connect-grant/route";
import { gatewayConfig } from "../lib/payments/gateway-config";
import { GATEWAY_UNAVAILABLE, GATEWAYS, isGatewayProvider } from "../lib/payments/gateways";
import {
  approveRefund,
  oneRefundAtATime,
  refuseCancelWithCapturedMoney,
  refuseRefundOfCancelledOrder,
} from "../lib/payments/gateway-refunds";
import { paidWithoutOrder } from "../lib/payments/paid-without-order";
import { refundOpen } from "../lib/payments/refund-needed";
import { refuseRefundOfUnsettled } from "../lib/payments/unsettled-payments";
import { CountByOwnerBody } from "./admin/unsettled-payments/[id]/count-by-owner/route";
import { RefundSentBody } from "./admin/unsettled-payments/[id]/refund-sent/route";
import { UnclearRefundBody } from "./admin/unsettled-payments/[id]/refunds/[refund_id]/answer/route";
import { SettleNoteBody } from "./admin/unsettled-payments/notes/[id]/settle/route";
import { askBeforePaymentStart, reopenBeforeComplete } from "../lib/payments/failed-payment-routes";
import { hasLimitedCoupon, hideMark, refuseMarkedCode } from "../lib/payments/kept-discount";
import { applyPaymentFee } from "../lib/payments/payment-fee";
import { sessionStartData } from "../lib/payments/session-data";
import { webhookFailureAnswer } from "../lib/payments/webhook-answer";
import { handleErrorWithPhoneClash } from "../lib/phone-clash";
import { noNulCharacter, withinLimits, plainPathOnly, validPathOnly } from "../lib/plain-path";
import { maskRequestLog } from "../lib/request-log";
import { hit, ipKey, rateLimit } from "../lib/rate-limit";
import { cartNeedsRedis } from "../lib/redis-outage";
import { signInNeedsRedis } from "../lib/sign-in-redis";
import { noteTurnstileConfig, turnstileGuard } from "../lib/turnstile";
import { adminWriteGuard } from "../lib/admin-write-guard";
import { StoreQuestionBody, StoreReviewBody } from "../lib/reviews";
import { addReservationOrders } from "../lib/reservation-orders";
import { holdTaxLock, regionTaxGuard, storeTaxGuard } from "../lib/tax-setting-guard";
import { revokeAtOnceOnly } from "../lib/api-key-revoke";
import { connectorGuard } from "../lib/rbac/connector-guard";
import { blockCoreRbac, rbacGuard, requireKeys } from "../lib/rbac/guard";
import {
  imageUploadsOnly,
  uploadSizeGuard,
  mediaLibraryDeletesOnly,
  privatePresignedOnly,
} from "../lib/upload-types";
import { keepGatewaysInRegion } from "../lib/payments/region-gateways";
import { protectLastOwner } from "../lib/rbac/owners";
import { keepProductsDeliverable, notePickupProfiles } from "../lib/shop-shipping-profile";
import { addStoreSaleUnits } from "../lib/store-sale-unit";
import { addStoreStock } from "../lib/store-stock";
import { container } from "@medusajs/framework";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { stripSuccessorKeys } from "../lib/discontinued";
import { checkProductText } from "../lib/product-text-guard";
import { productImportRights } from "../lib/rbac/product-import";
import { CHANGED_ITEM_STEPS } from "../lib/rbac/route-table";
import { staffPricesIncludeVat } from "../lib/staff-prices";
import { answerImportProblems, recheckImport } from "../workflows/hooks/product-import-check";
import { auditImportStrips } from "../workflows/hooks/product-import-metadata";

/**
 * Store product reads may request our linked catalogue data with `fields=` (#59, #299, #301).
 *
 * Medusa's core store product route validates `fields` against its own allow-list (and silently
 * drops anything else) before project middlewares run, so this middleware re-adds only fields
 * from the exact allowlist below. `<group>.*` is shorthand for that group's list; a wildcard is
 * never passed through. This matters because links are two-way: `brand.products.*` would walk
 * back to every product of the brand (drafts, other channels, raw prices). Cost price has no
 * link at all, so it can never be selected here.
 */
export const STORE_PRODUCT_LINK_FIELDS: Record<string, readonly string[]> = {
  brand: ["id", "name", "handle", "logo_url"],
  attribute_values: ["value_text", "value_list", "value_number", "value_bool"],
  // better: a number attribute's "X vs Y" winner rule (issue 194); spec_group: its spec table
  // group (issue 1500).
  "attribute_values.attribute": ["key", "label", "unit", "type", "options", "better", "spec_group"],
  "variants.price_info": ["call_for_price", "card_amount"],
};

const ALLOWED = new Set(
  Object.entries(STORE_PRODUCT_LINK_FIELDS).flatMap(([group, fields]) =>
    fields.map((f) => `${group}.${f}`),
  ),
);

export function linkedStoreFields(fieldsParam: unknown): string[] {
  if (typeof fieldsParam !== "string") return [];
  return fieldsParam.split(",").flatMap((raw) => {
    const f = raw.trim().replace(/^[+*]/, "");
    if (f.endsWith(".*")) {
      const group = f.slice(0, -2);
      return (STORE_PRODUCT_LINK_FIELDS[group] ?? []).map((x) => `${group}.${x}`);
    }
    return ALLOWED.has(f) ? [f] : [];
  });
}

/**
 * Server-owned order metadata: staff notes (#755) are append only, written by
 * POST /admin/orders/:id/notes alone; the COD call log (issue 343) by POST /admin/orders/:id/cod-call;
 * the delivery milestones (issue 789) by POST /admin/orders/:id/tracking alone (lock, rules,
 * audit). The core order route may not replace, forge or clear them through `metadata`
 * (issue 1563): the keys are dropped from its body (Medusa's "Edit metadata" drawer sends them back
 * unchanged on every save, so refusing would block it), and a null, empty or non-object
 * `metadata`, which Medusa would write as the whole object, is refused.
 */
const SERVER_ORDER_METADATA_KEYS = [
  "staff_notes",
  "cod_call",
  "tracking",
  STOCK_SHORT,
  STOCK_SHORT_SOLVED,
  USE_RESERVED,
  COUPON_USES,
];

// `__proto__` never counts: JSON.parse keeps it as an own key, a validator's parse drops it.
const metadataKeys = (m: object) => Object.keys(m).filter((k) => k !== "__proto__");

function dropServerKeys(target: Record<string, unknown> | undefined) {
  const m = target?.metadata as Record<string, unknown> | null | undefined;
  if (!m || typeof m !== "object") return;
  for (const key of SERVER_ORDER_METADATA_KEYS) delete m[key];
  // Nothing left to change: the rest of the update goes through without touching metadata.
  if (!metadataKeys(m).length) delete target!.metadata;
}

/** POST /admin/draft-orders: a draft keeps its metadata when it becomes an order (issue 2169). */
export function dropServerOrderMetadata(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Before or after Medusa's body validator: whichever body the handler reads.
  dropServerKeys(req.body as Record<string, unknown> | undefined);
  dropServerKeys(req.validatedBody as Record<string, unknown> | undefined);
  next();
}

export function guardServerOrderMetadata(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body === "object" && Object.hasOwn(body, "metadata")) {
    const meta = body.metadata;
    if (!meta || typeof meta !== "object" || Array.isArray(meta) || !metadataKeys(meta).length) {
      res.status(400).json({
        type: "invalid_data",
        message: "Send only the metadata keys to change; order metadata cannot be cleared.",
      });
      return;
    }
    // The handler writes `validatedBody`. Fail closed when it is missing, so this guard does not
    // depend on running after Medusa's body validator: both bodies are checked and stripped here.
    const validated = req.validatedBody as Record<string, unknown> | undefined;
    if (!validated || typeof validated !== "object") {
      res.status(500).json({
        type: "unexpected_state",
        message: "The order update could not be checked; nothing was saved.",
      });
      return;
    }
    dropServerKeys(body);
    dropServerKeys(validated);
  }
  next();
}

/**
 * Manual courier (#624): a shipment needs the tracking number the courier gave. Core Medusa
 * accepts a shipment without labels, so it is refused here with a clear message. At least
 * TRACKING_NUMBER_MIN characters (issue 1619) and nothing the guest lookup refuses (issue 1710):
 * it matches on this number. Spaces at the ends are taken off before it is saved. A parcel the
 * shop's own people bring has no number at all (issue 483): a made-up one would be a dead link.
 */
export function requireTrackingNumber(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as
    { labels?: unknown[]; additional_data?: { courier?: unknown } } | undefined;
  if (isOwnDelivery(body?.additional_data?.courier)) {
    if (!body?.labels?.length) return next();
    res.status(400).json({
      type: "invalid_data",
      message: "A parcel your own team brings has no tracking number. Leave it out.",
    });
    return;
  }
  if (!body?.labels?.length) return refuseTrackingNumber(res);
  return checkLabels(req, res, next);
}

const refuseTrackingNumber = (res: MedusaResponse) =>
  void res.status(400).json({
    type: "invalid_data",
    message: `Enter the courier's tracking number (at least ${TRACKING_NUMBER_MIN} characters) before marking the order shipped.`,
  });

/** The same rules for the labels of a new fulfilment, which may have none yet. */
export async function checkLabels(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as
    { labels?: ParcelLabel[]; additional_data?: { courier?: unknown } } | undefined;
  const labels = body?.labels ?? [];
  const ok =
    Array.isArray(labels) &&
    labels.every(
      (l) =>
        typeof l?.tracking_number === "string" &&
        l.tracking_number.trim().length >= TRACKING_NUMBER_MIN,
    );
  if (!ok) return refuseTrackingNumber(res);
  if (!labels.every((l) => TRACKING_NUMBER.test((l.tracking_number as string).trim()))) {
    res.status(400).json({
      type: "invalid_data",
      message:
        "A tracking number has only English letters, digits and signs, no spaces, and at most 64 characters.",
    });
    return;
  }
  // They end up in emails and on the account page.
  const problem = await parcelTextProblem(req.scope, labels, {
    courier: body?.additional_data?.courier,
    fulfillmentId: req.params.fulfillment_id,
  });
  if (problem) {
    res.status(400).json({ type: "invalid_data", message: problem });
    return;
  }
  // Core has checked and copied the body by now: the copy is what its route saves.
  const checked = req.validatedBody as typeof body;
  const data = checked?.additional_data;
  if (typeof data?.courier === "string") data.courier = unlinkedText(data.courier);
  for (const l of checked?.labels ?? []) {
    l.tracking_number = (l.tracking_number as string).trim();
    if (typeof l.tracking_url === "string") l.tracking_url = l.tracking_url.trim();
  }
  next();
}

function addLinkedFields(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  const extra = linkedStoreFields(req.query.fields);
  if (extra.length && req.queryConfig?.fields) {
    req.queryConfig.fields = [...new Set([...req.queryConfig.fields, ...extra])];
  }
  next();
}

/**
 * One order answers with its `metadata`, like the list does: Medusa leaves it out here even when it
 * is asked for, and the shop reads `pickup_ready` and `stock_short` from it. Only the public keys
 * reach the customer (`stripPrivateOrderMetadata`).
 */
function withOrderMetadata(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  if (req.queryConfig?.fields) {
    req.queryConfig.fields = [...new Set([...req.queryConfig.fields, "metadata"])];
  }
  next();
}

/** Raw body field as a rate-limit key (runs before validation, so it may be anything). */
const bodyKey = (field: string) => (req: MedusaRequest) => [
  identifierKey((req.body as Record<string, unknown> | undefined)?.[field]),
];

/** 405 for POST on a route that only starts a redirect (Google sign-in, #920). */
function methodNotAllowedPost(_req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Allow", "GET");
  res.status(405).json({ type: "not_allowed", message: "Method not allowed." });
}

/** 405 for a method a route must not serve (customer password logins are POST only). */
function methodNotAllowed(_req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Allow", "POST");
  res.status(405).json({ type: "not_allowed", message: "Method not allowed." });
}

/** Drops `email` from the invite-accept body, so the user is created with the invite's email. */
function inviteEmailOnly(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    if (body && typeof body === "object") delete (body as { email?: unknown }).email;
  }
  next();
}

/**
 * Cloudflare Turnstile bot check (issue 34) on the public forms that send or create something:
 * after the cheap per-IP cap, before validation. Off while TURNSTILE_SECRET_KEY is empty.
 * Request a product grants its token one reuse, for the "also notify me" stock alert it sends.
 */
export const turnstile = turnstileGuard();
export const turnstileGrantsReuse = turnstileGuard({ grantReuse: true });
export const turnstileAcceptsReuse = turnstileGuard({ acceptReuse: true });
noteTurnstileConfig();
// This file is read once at start, when the modules are ready.
if (process.env.NODE_ENV !== "test") void notePickupProfiles(container);
maskRequestLog();

/** Counts every demand form POST per IP before any parsing or DB work. */
const demandIpGuard = rateLimit({ name: "demand-any", windowSec: 600, perIp: 120 });

type Contact = { email?: string; phone?: string };
/** The contact sent with a requested lock: a Security package into the cart (issue 606), or its
 * quotation accepted (issue 609). */
const packageContact = (body: unknown) => {
  const b = body as { source?: { contact?: Contact }; contact?: Contact } | undefined;
  return b?.source?.contact ?? b?.contact;
};
/** Product requests, from their own form and from a Security package: counted together. */
const demandRequestLimit = rateLimit({
  name: "demand-request",
  windowSec: 600,
  perIp: 20,
  perIdentifier: 5,
  identifiers: (req) => {
    const b = packageContact(req.validatedBody) ?? (req.validatedBody as Contact);
    return [b.email, b.phone];
  },
});
/** Runs a guard only when the package comes with a contact. */
const withContact =
  (guard: (...args: Parameters<ReturnType<typeof rateLimit>>) => unknown) =>
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (packageContact(req.body)) await guard(req, res, next);
    else next();
  };

/** Wishlist writes (issue 196): plenty for a shopper tapping hearts, not for a script. */
const wishlistOn = requireThemeFlag("wishlist");
// Reviews and questions (issues 1428, 1429): 404 for shoppers while the shop has them off.
const reviewsOn = requireThemeFlag("reviews");
const qnaOn = requireThemeFlag("qna");
const wishlistLimit = (name: string) => ({
  name,
  windowSec: 600,
  perIp: 120,
  perIdentifier: 60,
  identifiers: (req: MedusaRequest) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
});

/**
 * Reviews and questions (issue 903): signed-in customers only. A cheap per-IP cap on every POST
 * first, then validation, then a cap per IP and per account on valid ones.
 */
const reviewIpGuard = rateLimit({ name: "review-any", windowSec: 600, perIp: 120 });
export const customerOnly = authenticate("customer", ["session", "bearer"]);

/**
 * A wrong current password on the password or email change (security review of PR 1528, L4)
 * counts on the same counter as a failed sign-in for that account ("phonepass-login-account",
 * keyed by the account's number): 5 failures in 15 minutes across all three, then 429. So a
 * stolen session cannot guess the password faster than the sign-in form allows.
 */
const wrongPasswordLimit = [
  attachLoginPhone,
  rateLimit({
    name: "phonepass-login-account",
    windowSec: 900,
    perIp: 30,
    perIdentifier: 5,
    countStatuses: [401],
    identifiers: (req) => [loginPhoneOf(req)],
  }),
];

/**
 * Staff sign-in, per IP and whatever the answer: 10 a minute and 40 an hour on each route (owner
 * decision 19 Dec 2026: admin. may run without Cloudflare Access, ADMIN_ACCESS=off). One sign-in
 * is one POST to each route. Set so it never fires before the failed-login limit below (10 per
 * IP in 15 minutes) for failures; it caps a burst of any answers.
 */
const staffSignInLimits = (route: string) => [
  rateLimit({ name: `staff-signin-${route}-minute`, windowSec: 60, perIp: 10 }),
  rateLimit({ name: `staff-signin-${route}-hour`, windowSec: 3600, perIp: 40 }),
];
export const staffEmailpassLimits = staffSignInLimits("emailpass");
export const staffSessionLimits = staffSignInLimits("session");

/**
 * Failed staff logins (security review L2): 10 per IP in 15 minutes, then 429. The lock per
 * account and network, and per account over all networks, is `staffLoginLockout` (issue 288),
 * which answers like a wrong password instead.
 */
export const staffFailedLoginLimits = [
  rateLimit({ name: "staff-login", windowSec: 900, perIp: 10, countStatuses: [401] }),
];

/**
 * The rest of the staff sign-in surface (review of #1474, M1 and M3), per IP. Medusa itself voids
 * an MFA challenge after 5 wrong codes (auth module `challenge_max_attempts`, pinned in
 * medusa-config.ts); this stops one address from opening challenge after challenge.
 */
export const staffMfaLimits = [
  rateLimit({ name: "staff-mfa-minute", windowSec: 60, perIp: 5 }),
  rateLimit({ name: "staff-mfa-hour", windowSec: 3600, perIp: 20 }),
];
export const staffVerificationLimit = rateLimit({
  name: "staff-verification",
  windowSec: 900,
  perIp: 10,
});
export const staffResetLimit = rateLimit({
  name: "staff-reset",
  windowSec: 900,
  perIp: 10,
  perIdentifier: 3,
  identifiers: bodyKey("identifier"),
});
/** Setting the new password from the emailed link, as for customers: room for a few mistakes. */
export const staffResetUpdateLimit = rateLimit({
  name: "staff-reset-update",
  windowSec: 900,
  perIp: 10,
  message:
    "Too many tries. Wait 15 minutes, then try again. / অনেকবার চেষ্টা করা হয়েছে। 15 মিনিট পর আবার চেষ্টা করুন।",
});
const perCustomer = (name: string, perIdentifier: number) =>
  rateLimit({
    name,
    windowSec: 3600,
    perIp: 30,
    perIdentifier,
    identifiers: (req) => [
      (req as { auth_context?: { actor_id?: string } }).auth_context?.actor_id,
    ],
  });

/**
 * Starting an online payment (#491) calls the gateway, so it is capped per IP and per payment
 * collection (= per cart). Cash on delivery and pay at showroom are not counted.
 */
const gatewaySessionLimit = rateLimit({
  name: "payment-session",
  windowSec: 900,
  // Shoppers on mobile data share addresses (CGNAT); the per-cart limit is the tight one.
  perIp: 30,
  perIdentifier: 5,
  identifiers: (req) => [req.params.id],
});
/** Each answer asks the gateway (issue 1887): a page load per call, so roomy for a real shopper. */
const openPaymentLimit = rateLimit({
  name: "open-payment",
  windowSec: 900,
  perIp: 120,
  perIdentifier: 30,
  identifiers: (req) => [req.params.id],
});
function gatewaySessionGuard(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const provider = (req.body as { provider_id?: unknown } | undefined)?.provider_id;
  const gateway = GATEWAYS.find((g) => g.provider_id === provider);
  if (!gateway) return next();
  return gatewaySessionLimit(req, res, (err?: unknown) => {
    if (err) return next(err);
    // Switched off: refused before core opens a session, which would count as an unfinished
    // payment (lib/payments/open-sessions.ts). gatewayConfig never throws.
    void gatewayConfig(gateway.slug).then((cfg) =>
      cfg?.enabled
        ? next()
        : next(new MedusaError(MedusaError.Types.NOT_ALLOWED, GATEWAY_UNAVAILABLE)),
    );
  });
}

/** A draft order becomes an order only when there is stock for all its lines (issue 1796). */
async function draftOrderStockGuard(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    // The admin keeps its language in this cookie, on the backend's own address.
    const lang = /(?:^|;\s*)lng=(en|bn)\b/.exec(req.headers.cookie ?? "")?.[1];
    await assertDraftOrderStock(req.scope, req.params.id!, lang as "en" | "bn" | undefined);
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * No new payment of any kind, cash on delivery included, while staff decide about money the shop
 * already holds for this cart: they may place its order by hand, or the shopper would pay twice.
 */
async function refundOpenGuard(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const id = req.params.id!;
  try {
    if ((await refundOpen(id)) || (await collectionHoldsMoney(req.scope, id)))
      refuseCart(res, id, "paying");
    else next();
  } catch (err) {
    next(err);
  }
}

/**
 * An online payment never starts for a cart there is too little stock for (issue 1795). Has the
 * shopper paid for this cart before, they are not told "sold out" but that the payment is safe.
 */
async function gatewayStockGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const provider = (req.body as { provider_id?: unknown } | undefined)?.provider_id;
  if (!isGatewayProvider(provider)) return next();
  const id = req.params.id!;
  try {
    await assertStockBeforePayment(req.scope, id);
    next();
  } catch (err) {
    const short = (err as { code?: unknown }).code === MedusaError.Codes.INSUFFICIENT_INVENTORY;
    const paid =
      short &&
      (await paidWithoutOrder(req.scope, id).catch((failed: Error) => {
        // Not the message: a database error can hold customer data.
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(
            `[payments] too little stock, and the earlier payments of ${id} could not be read: ${failed.name}`,
          );
        return false;
      }));
    if (paid) refuseCart(res, id, "paying");
    else next(err);
  }
}

const COUPON_STARTS_PER_HOUR = 10;
/** How often an online payment is started with a coupon that has a limit, per address and hour. */
async function couponStartLimit(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const provider = (req.body as { provider_id?: unknown } | undefined)?.provider_id;
  try {
    if (!isGatewayProvider(provider) || !(await hasLimitedCoupon(req.scope, req.params.id!))) {
      return next();
    }
    const starts = await hit(`rl:coupon-start:ip:${ipKey(req.ip)}`, 3600);
    if (starts <= COUPON_STARTS_PER_HOUR) return next();
    // Many customers can share an address: staff see how often it happens.
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn("[payments] a payment with a limited coupon was refused: 10 started from one address");
    res.setHeader("Retry-After", "3600");
    res.status(429).json({
      type: "too_many_requests",
      code: "coupon_starts",
      // The storefront knows it by this text.
      message: "Too many payments were started with this coupon. Wait, or pay without the coupon.",
    });
  } catch (err) {
    next(err);
  }
}

/**
 * The online-payment fee (issue 494): before core opens a session, the cart gets the fee of the
 * chosen method (none for cash on delivery or pay at showroom) and the payment collection the
 * total with it, so the gateway is asked for exactly that amount. Nothing in the request but
 * the provider is read; the fee comes from the saved percent and Medusa's own cart total.
 */
async function paymentFeeOnSession(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const provider = (req.body as { provider_id?: unknown } | undefined)?.provider_id;
    await applyPaymentFee(req.scope, req.params.id!, provider);
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Coupon codes (issue 912) must not be guessable cheaply: refused codes (400) are counted per
 * IP and per cart; accepted ones are not. Shoppers on mobile data share addresses (CGNAT), so
 * the per-cart limit is the tight one.
 */
const couponLimit = rateLimit({
  name: "coupon",
  windowSec: 900,
  perIp: 20,
  perIdentifier: 8,
  identifiers: (req) => [req.params.id],
  countStatuses: [400],
});

/**
 * Public reads that cost many queries, and cart creation (security review L2): per IP. The
 * storefront server makes these calls itself over the private network (cached pages) and is
 * not counted; a shopper's cart is created by a storefront server action that passes the
 * shopper's IP on. A Cloudflare rule in front covers the whole API (infra/README.md).
 */
const PUBLIC_LIMITS = {
  quantityPrices: rateLimit({
    name: "quantity-prices",
    windowSec: 60,
    perIp: 120,
    skipPrivateNetwork: true,
  }),
  priceHistory: rateLimit({
    name: "price-history",
    windowSec: 60,
    perIp: 120,
    skipPrivateNetwork: true,
  }),
  // The storefront's 404 page reports a missing address, once per page view; it passes the
  // visitor's IP on (internal route, issue 517).
  notFound: rateLimit({ name: "not-found", windowSec: 60, perIp: 30 }),
  // The server copy of a Meta Pixel event (issue 558), passed on by the storefront with the
  // visitor's IP (internal route): a shopper sends a few per visit.
  metaEvents: rateLimit({ name: "meta-events", windowSec: 60, perIp: 30 }),
  filterPages: rateLimit({
    name: "filter-pages",
    windowSec: 60,
    perIp: 120,
    skipPrivateNetwork: true,
  }),
  // Shoppers on mobile data share addresses (CGNAT), and one cart is made per shopper.
  cartCreate: rateLimit({
    name: "cart-create",
    windowSec: 600,
    perIp: 60,
    skipPrivateNetwork: true,
  }),
  // Once or twice per order (issue 1814).
  cartPrices: rateLimit({
    name: "cart-prices",
    windowSec: 600,
    perIp: 120,
    skipPrivateNetwork: true,
  }),
};

/** Counts every contact form POST per IP, invalid ones too. Medusa has read the body by then. */
const contactIpGuard = rateLimit({ name: "contact-any", windowSec: 3600, perIp: 40 });

/** A message that carries a file costs storage: 5 per IP per hour (invalid ones too). */
const contactFileLimit = rateLimit({ name: "contact-file", windowSec: 3600, perIp: 5 });
const contactFileIpGuard = (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) =>
  (req.body as { attachment?: unknown } | undefined)?.attachment
    ? contactFileLimit(req, res, next)
    : next();

/**
 * A staff save of `seo_noindex` through the core product route makes the flag staff-owned: the
 * loader's `seo_noindex_auto` reasons are deleted (empty string = remove, Medusa merges
 * metadata), so neither a re-import nor `import:images` changes it afterwards (#65).
 */
export function staffOwnsNoindex(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Core validation may already have run (validatedBody) or not (body): mark both.
  for (const b of [req.body, req.validatedBody]) {
    const meta = (b as { metadata?: unknown } | undefined)?.metadata;
    if (meta && typeof meta === "object" && !Array.isArray(meta) && "seo_noindex" in meta) {
      (meta as Record<string, unknown>).seo_noindex_auto = "";
    }
  }
  next();
}

/**
 * Keeps core product writes from bypassing `POST /admin/products/:id/discontinued` (its checks and
 * audit; issue 179 review L2): `successor_id` / `redirect_to_successor` are stripped from the
 * core route's metadata, and so is `in_stock_min`, which only `POST
 * /admin/products/:id/stock-threshold` sets (issue 817). Medusa merges product metadata, so the
 * stored values stay as they are;
 * the admin's "Edit metadata" screen sends the whole object, and refusing it would block every
 * metadata edit of a product with a successor (review L2'). Turning `manufacturer_discontinued`
 * off there still switches the redirect off.
 */
export function guardSuccessorMetadata(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  for (const b of [req.body, req.validatedBody]) {
    stripSuccessorKeys(b as { metadata?: unknown } | undefined);
  }
  next();
}

/**
 * Same guard for `POST /admin/products/batch` (issue 1316): every product in the `create` and
 * `update` arrays is stripped like a single-product write.
 */
export function guardSuccessorMetadataBatch(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  for (const b of [req.body, req.validatedBody]) {
    const body = b as { create?: unknown; update?: unknown } | undefined;
    for (const list of [body?.create, body?.update]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        stripSuccessorKeys(item as { metadata?: unknown } | null | undefined);
      }
    }
  }
  next();
}

/**
 * The product text keys of issue 303 (`title_bn`, `description_bn`, `warranty_text(_bn)`,
 * `content_status`) pass the content route's validation on the core product routes too, single
 * and batch: 400 with the same messages, cleaned values written back.
 */
export function guardProductText(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  for (const b of [req.body, req.validatedBody]) {
    const body = b as { create?: unknown; update?: unknown } | undefined;
    const batch = [body?.create, body?.update].flatMap((list) => (Array.isArray(list) ? list : []));
    for (const product of [body, ...batch]) {
      const error = checkProductText(product as { metadata?: unknown } | undefined);
      if (error) {
        res.status(400).json({ type: "invalid_data", message: error });
        return;
      }
    }
  }
  next();
}

/** Invoice PDFs: 30 per staff member and 120 per IP in 15 minutes. */
const invoiceLimit = (name: string) =>
  rateLimit({
    name,
    windowSec: 900,
    perIp: 120,
    perIdentifier: 30,
    identifiers: (req) => [
      (req as MedusaRequest & { auth_context?: { actor_id?: string } }).auth_context?.actor_id,
    ],
  });

/** Banner photo size (issue 329): each call makes one outbound HEAD request. 120 a minute per IP. */
const bannerImageSizeLimit = rateLimit({ name: "banner-image-size", windowSec: 60, perIp: 120 });

/** Package builder (#551): every call reads the catalogue, so a per-IP cap first. */
const builderLimit = rateLimit({ name: "builder", windowSec: 600, perIp: 300 });
/** …and a per-minute cap, so a burst cannot use the 10-minute budget at once. */
const builderBurst = rateLimit({ name: "builder-minute", windowSec: 60, perIp: 60 });
/** A PDF costs more than an answer: at most 20 quotes per IP in 10 minutes (#597). */
const quoteLimit = rateLimit({ name: "builder-quote", windowSec: 600, perIp: 20 });
/** The anonymous counter's ping (issue 569): a page view sends at most ten. */
const metricsLimit = rateLimit({ name: "builder-metrics", windowSec: 60, perIp: 60 });
/** A shared link is a stored row (issue 600): at most 20 new links per IP in 10 minutes. */
const shareLimit = rateLimit({ name: "builder-share", windowSec: 600, perIp: 20 });
/** A quotation saved to the account (#607): a PDF render and a stored file, so per account too. */
const accountQuoteLimit = rateLimit({
  name: "account-quote",
  windowSec: 600,
  perIp: 20,
  perIdentifier: 10,
  identifiers: (req: MedusaRequest) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
});

/**
 * "Email me this quote" (issue 603): a PDF render and an email, so at most 5 sent emails per
 * customer an hour (20 per IP). Only a sent email counts: a refusal or a busy renderer does not.
 */
const quoteEmailLimit = rateLimit({
  name: "builder-quote-email",
  windowSec: 3600,
  perIp: 20,
  perIdentifier: 5,
  identifiers: (req: MedusaRequest) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
  countStatuses: [200],
});

/**
 * Builder leads (issue 610): a per-IP cap before validation (junk counts too), then a tighter cap
 * on valid requests per IP and per mobile. Limits allow a shared mobile (CGNAT) IP. A mobile also
 * has a daily cap (issue 1585), so a stranger's number cannot bring many staff calls.
 */
const leadIpGuard = rateLimit({ name: "builder-lead-any", windowSec: 3600, perIp: 30 });
const leadLimit = rateLimit({
  name: "builder-lead",
  windowSec: 3600,
  perIp: 10,
  perIdentifier: 3,
  identifiers: (req: MedusaRequest) => [(req.validatedBody as { phone?: string }).phone],
});
/** Per IP: no tighter than the hourly cap over a day. */
// Honeypot posts count too: they use up the mobile's daily allowance (issue 1614).
const leadDayLimit = rateLimit({
  name: "builder-lead-day",
  windowSec: 86400,
  perIp: 240,
  perIdentifier: 5,
  identifiers: (req: MedusaRequest) => [(req.validatedBody as { phone?: string }).phone],
});

/** What an exchange or a claim takes back and sends out. */
const IN_AND_OUT = [
  "inbound/items",
  "inbound/shipping-method",
  "outbound/items",
  "outbound/shipping-method",
] as const;

export default defineMiddlewares({
  errorHandler: handleErrorWithPhoneClash,
  routes: [
    // Stays first, on every route: request paths must be valid, bodies without very many levels
    // or parts, and texts without a NUL character.
    { matcher: "/", middlewares: [validPathOnly, withinLimits, noNulCharacter] },
    // A customer token or session issued before a password change or an email change (issue 789)
    // is refused on every store route; core Medusa checks this only when a token is refreshed.
    // customerFacingAnswers: store answers carry only customer-facing order fields and product
    // metadata.
    {
      matcher: "/store/*",
      middlewares: [customerFacingAnswers, rejectRevokedCustomerSession],
    },
    // A quick "try again" while Redis is away, never half an order (issue 1797).
    { matcher: "/store/carts*", middlewares: [cartNeedsRedis] },
    { matcher: "/store/payment-collections*", middlewares: [cartNeedsRedis] },
    // CCTV Package Builder (#551): 404 while `features.packageBuilder` is off.
    {
      matcher: "/store/builder/cctv/evaluate",
      methods: ["POST"],
      middlewares: [builderOn, builderBurst, builderLimit, validateAndTransformBody(EvaluateBody)],
    },
    {
      matcher: "/store/builder/cctv/quick-quote",
      methods: ["POST"],
      middlewares: [
        builderOn,
        builderBurst,
        builderLimit,
        validateAndTransformBody(QuickQuoteBody),
      ],
    },
    {
      matcher: "/store/builder/cctv/quick-quotes",
      methods: ["POST"],
      middlewares: [
        builderOn,
        builderBurst,
        builderLimit,
        validateAndTransformBody(QuickQuotesBody),
      ],
    },
    {
      matcher: "/store/builder/cctv/quote",
      methods: ["POST"],
      middlewares: [
        builderOn,
        builderBurst,
        builderLimit,
        quoteLimit,
        validateAndTransformBody(QuoteBody),
      ],
    },
    // Signed in only: sent to the customer's own account email (owner, 23 Dec).
    {
      matcher: "/store/builder/cctv/quote/email",
      methods: ["POST"],
      middlewares: [
        builderOn,
        authenticate("customer", ["session", "bearer"]),
        validateAndTransformBody(QuoteBody),
        builderBurst,
        builderLimit,
        quoteEmailLimit,
      ],
    },
    {
      matcher: "/store/builder/cctv/options/:step",
      methods: ["GET"],
      middlewares: [builderOn, builderBurst, builderLimit],
    },
    // Read-only shared package links (issue 600): public, so per-IP caps; a new link is a stored
    // row, so its own cap as well.
    {
      matcher: "/store/builder/cctv/share",
      methods: ["POST"],
      middlewares: [
        builderOn,
        builderBurst,
        builderLimit,
        shareLimit,
        validateAndTransformBody(ShareBody),
      ],
    },
    {
      matcher: "/store/builder/cctv/share/:code",
      methods: ["GET"],
      middlewares: [builderOn, builderBurst, builderLimit],
    },
    // The insights counter (issue 569): the route checks the body and the switch itself, so every
    // call gets the same empty answer.
    { matcher: "/store/builder/metrics", methods: ["POST"], middlewares: [metricsLimit] },
    // Security Package Builder (issue 606): 404 while the theme's `security_builder` is off.
    {
      matcher: "/store/builder/security/evaluate",
      methods: ["POST"],
      middlewares: [
        securityBuilderOn,
        builderBurst,
        builderLimit,
        validateAndTransformBody(SecurityEvaluateBody),
      ],
    },
    {
      matcher: "/store/builder/security/terminals",
      methods: ["POST"],
      middlewares: [
        securityBuilderOn,
        builderBurst,
        builderLimit,
        validateAndTransformBody(SecurityEvaluateBody),
      ],
    },
    // Its PDF quote and shared link (issue 609): the same caps as the CCTV ones.
    {
      matcher: "/store/builder/security/quote",
      methods: ["POST"],
      middlewares: [
        securityBuilderOn,
        builderBurst,
        builderLimit,
        quoteLimit,
        validateAndTransformBody(SecurityQuoteBody),
      ],
    },
    {
      matcher: "/store/builder/security/share",
      methods: ["POST"],
      middlewares: [
        securityBuilderOn,
        builderBurst,
        builderLimit,
        shareLimit,
        validateAndTransformBody(SecurityShareBody),
      ],
    },
    // A shared link of any builder; the route answers 404 for one that is switched off.
    {
      matcher: "/store/builder/share/:code",
      methods: ["GET"],
      middlewares: [anyBuilderOn, builderBurst, builderLimit],
    },
    // "Book site survey" / "Talk to an engineer" (issue 610): a guest form like the contact form.
    {
      matcher: "/store/builder/leads",
      methods: ["POST"],
      middlewares: [
        builderOn,
        leadIpGuard,
        turnstile,
        validateAndTransformBody(StoreBuilderLead),
        leadLimit,
        leadDayLimit,
      ],
    },
    // Writes only from the admin app itself, as JSON (security review 12 Dec, H1, issue 371).
    // Staff permissions on every admin route, deny by default (#284, src/lib/rbac/route-table.ts).
    // Bind the staff actor for workflow hooks (issue 852), then audit every successful core write (#294).
    {
      matcher: "/admin/*",
      // holdStockLock (issue 1622): core stock writes run alone per product, audit included.
      // checkStockEdit (issue 1813): the quantity's limits and "changed meanwhile", under that lock.
      middlewares: [
        adminWriteGuard,
        rbacGuard,
        // Multipart bodies over the limit are refused before Medusa's multer reads them (#2337).
        uploadSizeGuard,
        takeMarginReason,
        takeExpectedVersion,
        bindAuditActor,
        holdStockLock,
        checkStockEdit,
        auditCoreWrites,
      ],
    },
    // Counting switched on again: the variant's own stock items come back (issue 2317).
    {
      matcher: "/admin/products/:id/variants/:variant_id",
      methods: ["POST"],
      middlewares: [countAgainWithOwnItems],
    },
    {
      matcher: "/admin/products/:id/variants/batch",
      methods: ["POST"],
      middlewares: [countAgainWithOwnItems],
    },
    { matcher: "/auth/user/*", middlewares: [adminWriteGuard] },
    // A staff session or token from before the account's sessions were ended (issue 290).
    // … and one whose session is over; every staff token gets its session id (issue 288).
    // plainPathOnly stays first: auth and webhook paths must be plain.
    { matcher: "/auth/*", middlewares: [plainPathOnly, staffSessionRevocation, staffSessions] },
    { matcher: "/hooks/*", middlewares: [plainPathOnly] },
    // Public uploads are images only, typed from their bytes (H1); runs after Medusa's multer.
    { matcher: "/admin/uploads", methods: ["POST"], middlewares: [imageUploadsOnly] },
    // The same check for every way to delete a file (issue 1970): only DELETE /admin/media/:id,
    // which refuses a file in use. No screen uses this route of Medusa.
    { matcher: "/admin/uploads/:id", methods: ["DELETE"], middlewares: [mediaLibraryDeletesOnly] },
    {
      matcher: "/admin/uploads/presigned-urls",
      methods: ["POST"],
      middlewares: [privatePresignedOnly],
    },
    { matcher: "/rbac/*", middlewares: [blockCoreRbac] },
    // Connectors that need a second permission to change (catalog.ts `edit_requires`).
    { matcher: "/admin/integrations/*", middlewares: [connectorGuard] },
    // Defence in depth on money and export routes: re-check the key on the exact route (C1).
    {
      matcher: "/admin/customers/export",
      methods: ["POST"],
      middlewares: [requireKeys("customers.export")],
    },
    {
      matcher: "/admin/payments/:id/refund",
      methods: ["POST"],
      middlewares: [
        requireKeys("refunds.create"),
        oneRefundAtATime,
        ...nextOrderStep(orderOfPayment),
        refuseOpenChange,
        refuseRefundOfCancelledOrder,
        refuseRefundOfUnsettled,
        // Last: the handler, and nothing else, runs with this staff member's approval.
        approveRefund,
      ],
    },
    {
      matcher: "/admin/unsettled-payments/:id/count-by-owner",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CountByOwnerBody)],
    },
    {
      matcher: "/admin/unsettled-payments/:id/refund-sent",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(RefundSentBody)],
    },
    {
      matcher: "/admin/unsettled-payments/:id/refunds/:refund_id/answer",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UnclearRefundBody)],
    },
    {
      matcher: "/admin/unsettled-payments/notes/:id/settle",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SettleNoteBody)],
    },
    {
      matcher: "/admin/orders/:id/credit-lines",
      methods: ["POST"],
      middlewares: [
        requireKeys("refunds.create"),
        ...nextOrderStep(orderInPath),
        refuseOpenChange,
        keepCashOpenAfter,
      ],
    },
    // Batch invoices hold customers' names, phones and addresses (security review M1): a bound
    // on how many one staff member can pull, counted per user (a showroom shares one IP).
    {
      matcher: "/admin/invoices",
      methods: ["GET"],
      middlewares: [invoiceLimit("admin-invoices")],
    },
    // The single invoice has the same details: the same bound, counted on its own.
    {
      matcher: "/admin/orders/:id/invoice.pdf",
      methods: ["GET"],
      middlewares: [invoiceLimit("admin-invoice")],
    },
    {
      matcher: "/admin/home-banners/image-size",
      methods: ["GET"],
      middlewares: [bannerImageSizeLimit],
    },
    // Parcel labels (issue 495) hold the same details: the same bound, counted on its own.
    {
      matcher: "/admin/parcel-labels",
      methods: ["GET"],
      middlewares: [invoiceLimit("admin-parcel-labels")],
    },
    { matcher: "/admin/users/:id", methods: ["DELETE"], middlewares: [protectLastOwner] },
    { matcher: "/admin/api-keys/:id/revoke", methods: ["POST"], middlewares: [revokeAtOnceOnly] },
    // An online gateway stays in its region (issue 2174).
    {
      matcher: "/admin/regions/:id",
      methods: ["POST", "DELETE"],
      middlewares: [keepGatewaysInRegion],
    },
    // The VAT values Medusa keeps itself: only the Owner changes them, as in Settings → Tax.
    { matcher: "/admin/regions/:id", methods: ["POST"], middlewares: [regionTaxGuard] },
    {
      matcher: "/admin/stores/:id",
      methods: ["POST"],
      middlewares: [storeNameGuard, storeTaxGuard],
    },
    { matcher: "/admin/settings/tax", methods: ["POST"], middlewares: [holdTaxLock] },
    { matcher: "/admin/price-preferences", methods: ["POST"], middlewares: [holdTaxLock] },
    {
      matcher: "/admin/price-preferences/:id",
      methods: ["POST", "DELETE"],
      middlewares: [holdTaxLock],
    },
    // Settings Medusa saves but that never work in the shop (issue 2051), and no promotion below
    // cost plus the minimum margin without a reason (issue 352).
    {
      matcher: "/admin/promotions",
      methods: ["POST"],
      middlewares: [refuseDeadPromotion, refuseClashingPromotion, promotionMarginGuard],
    },
    {
      matcher: "/admin/promotions/:id",
      methods: ["POST"],
      middlewares: [promotionWrite, refuseDeadPromotion, promotionMarginGuard],
    },
    // Two people saving the same promotion or price list (issue 2429, lib/record-version.ts).
    {
      matcher: "/admin/promotions/:id",
      methods: ["GET"],
      middlewares: [promotionVersionOnRead],
    },
    {
      matcher: "/admin/price-lists/:id",
      methods: ["GET"],
      middlewares: [priceListVersionOnRead],
    },
    {
      matcher: "/admin/promotions/:id/buy-rules/batch",
      methods: ["POST"],
      middlewares: [promotionWrite],
    },
    { matcher: "/admin/campaigns/:id", methods: ["POST"], middlewares: [campaignWrite] },
    {
      matcher: "/admin/campaigns/:id/promotions",
      methods: ["POST"],
      middlewares: [campaignPromotionsWrite],
    },
    {
      matcher: "/admin/price-lists/:id/products",
      methods: ["POST"],
      middlewares: [priceListProductsWrite],
    },
    {
      matcher: "/admin/promotions/:id/rules/batch",
      methods: ["POST"],
      middlewares: [promotionWrite, promotionRulesMarginGuard(false)],
    },
    {
      matcher: "/admin/promotions/:id/target-rules/batch",
      methods: ["POST"],
      middlewares: [promotionWrite, promotionRulesMarginGuard(true)],
    },
    {
      matcher: "/admin/promotions/:id/activate",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(ActivatePromotionBody), promotionWrite],
    },
    // No selling price below cost plus the minimum margin without the Owner's reason, on Medusa's
    // own price routes too (issue 2435); products are below, with their other checks.
    {
      matcher: "/admin/products/:id/variants/batch",
      methods: ["POST"],
      middlewares: [variantBatchMarginGuard],
    },
    {
      matcher: "/admin/products/:id/variants/:variant_id",
      methods: ["POST"],
      middlewares: [variantPriceMarginGuard],
    },
    {
      matcher: "/admin/price-lists",
      methods: ["POST"],
      middlewares: [newPriceListMarginGuard],
    },
    {
      matcher: "/admin/price-lists/:id",
      methods: ["POST"],
      middlewares: [priceListMarginGuard],
    },
    {
      matcher: "/admin/price-lists/:id/prices/batch",
      methods: ["POST"],
      middlewares: [priceListPricesMarginGuard],
    },
    // One discount on the delivery of a staff order (issue 2073).
    {
      matcher: "/admin/draft-orders",
      methods: ["POST"],
      middlewares: [refuseSecondDeliveryCode],
    },
    {
      matcher: "/admin/draft-orders/:id/edit/promotions",
      methods: ["POST"],
      middlewares: [refuseSecondDeliveryCode],
    },
    // Two discounts on the delivery of a staff order can't be saved (issue 2108).
    {
      matcher: "/admin/draft-orders/:id/edit/confirm",
      methods: ["POST"],
      middlewares: [refuseTwoDeliveryDiscounts],
    },
    // An item staff type in themselves, such as "Installation", has the VAT in its price (issue 2122).
    ...["/admin/draft-orders", "/admin/draft-orders/:id/edit/items"].map((matcher) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [staffPricesIncludeVat],
    })),
    // Only the cart's package route tags a line (issues 594, 609), also not on a staff order. An
    // update is merged into the line, so a real package keeps its own data.
    ...[
      "/admin/draft-orders",
      "/admin/draft-orders/:id/edit/items",
      "/admin/draft-orders/:id/edit/items/item/:item_id",
      "/admin/order-edits/:id/items",
      "/admin/order-edits/:id/items/item/:item_id",
    ].map((matcher) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [stripPackageMetadata],
    })),
    ...[
      "/admin/draft-orders/:id/edit/items/item/:item_id",
      "/admin/order-edits/:id/items/item/:item_id",
    ].map((matcher) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [keepLineMetadata],
    })),
    // The email of a staff order in small letters (issue 2050); on create: hooks/normal-email.ts.
    { matcher: "/admin/draft-orders/:id", methods: ["POST"], middlewares: [normalEmailBody] },
    // Customer phone numbers: search by local or +880 form (orders and drafts too, #2058), and save
    // staff-typed numbers the same way the store does ("01XXXXXXXXX", #333).
    ...["/admin/customers", "/admin/orders", "/admin/draft-orders"].map((matcher) => ({
      matcher,
      methods: ["GET" as const],
      middlewares: [normalisePhoneSearch],
    })),
    // An export takes the search text of the list it was started from.
    ...["/admin/customers/export", "/admin/orders/export"].map((matcher) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [normalisePhoneSearch],
    })),
    // A product at an address of the shop itself or of a main category (issue 391), before the
    // checks further down that claim something.
    ...["/admin/products", "/admin/products/batch", "/admin/products/:id"].map((matcher) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [productHandleGuard],
    })),
    {
      matcher: "/admin/customers",
      methods: ["POST"],
      middlewares: [normaliseCustomerPhoneBody],
    },
    {
      matcher: "/admin/customers/:id",
      methods: ["POST"],
      middlewares: [normaliseCustomerPhoneBody, adminAccountEmailGuard, adminPhonepassPhoneGuard],
    },
    {
      matcher: "/admin/customers/:id/erase",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(EraseCustomerBody)],
    },
    {
      matcher: "/admin/orders/:id/erase",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(EraseOrderBody)],
    },
    {
      matcher: "/admin/customers/:id/email-recovery",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(RecoverEmailBody)],
    },
    {
      matcher: "/admin/products",
      methods: ["POST"],
      middlewares: [guardSuccessorMetadata, guardProductText, holdPhotoLock],
    },
    {
      matcher: "/admin/products/batch",
      methods: ["POST"],
      middlewares: [
        guardSuccessorMetadataBatch,
        guardProductText,
        productBatchMarginGuard,
        holdPhotoLock,
      ],
    },
    {
      matcher: "/admin/products/:id",
      methods: ["POST"],
      // checkProductStaleWrite last: it claims the product's updated_at (issue 2325); an unknown
      // brand is refused before the claim (issue 2336).
      middlewares: [
        staffOwnsNoindex,
        guardSuccessorMetadata,
        guardProductText,
        productMarginGuard,
        checkProductBrand,
        holdPhotoLock,
        checkProductStaleWrite,
      ],
    },
    // Medusa's CSV import: a note in the audit log when guarded keys were left out (issue 1627).
    // The file is checked at the upload and again before the import starts (issue 1964).
    {
      matcher: "/admin/products/import",
      methods: ["POST"],
      middlewares: [productImportRights, auditImportStrips, answerImportProblems],
    },
    {
      matcher: "/admin/products/imports",
      methods: ["POST"],
      middlewares: [productImportRights, auditImportStrips, answerImportProblems],
    },
    {
      matcher: "/admin/products/import/:transaction_id/confirm",
      methods: ["POST"],
      middlewares: [productImportRights, recheckImport, importMarginGuard],
    },
    {
      matcher: "/admin/products/imports/:transaction_id/confirm",
      methods: ["POST"],
      middlewares: [productImportRights, recheckImport, importMarginGuard],
    },
    {
      matcher: "/admin/users/:id/role",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(AssignRoleBody)],
    },
    // Runs after core's own body check, so `validatedBody` is there.
    {
      matcher: "/admin/product-categories",
      methods: ["POST"],
      middlewares: [categoryWrite, categoryHandleGuard, refreshShopAfterCategory],
    },
    {
      matcher: "/admin/product-categories/:id",
      methods: ["POST"],
      middlewares: [categoryWrite, categoryHandleGuard, refreshShopAfterCategory],
    },
    // Two people saving the same category (issue 391, lib/category-write.ts).
    {
      matcher: "/admin/product-categories/:id",
      methods: ["GET"],
      middlewares: [categoryVersionOnRead],
    },
    {
      matcher: "/admin/product-categories/:id",
      methods: ["DELETE"],
      middlewares: [categoryWrite, refreshShopAfterCategory],
    },
    { matcher: "/admin/categories/:id/content", methods: ["POST"], middlewares: [categoryWrite] },
    {
      matcher: "/admin/categories/:id/move",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(MoveCategoryBody)],
    },
    {
      matcher: "/admin/roles/:key/duplicate",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(DuplicateRoleBody)],
    },
    {
      matcher: "/admin/roles/:key/mfa",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(RoleMfaBody)],
    },
    {
      matcher: "/admin/roles/:key/permissions",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(RolePermissionsBody)],
    },
    {
      matcher: "/admin/users/:id/support-access",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SupportAccessBody)],
    },
    {
      matcher: "/admin/brands",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateBrandBody)],
    },
    {
      matcher: "/admin/products/:id/check",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(FlagBody)],
    },
    {
      matcher: "/admin/products/:id/check/resolve",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(ResolveBody)],
    },
    {
      matcher: "/admin/brands/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateBrandBody)],
    },
    {
      matcher: "/admin/redirects",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateRedirectBody)],
    },
    {
      matcher: "/admin/redirects/not-found",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(DismissBody)],
    },
    {
      matcher: "/store/not-found",
      methods: ["POST"],
      middlewares: [PUBLIC_LIMITS.notFound, validateAndTransformBody(NotFoundBody)],
    },
    // The route checks the body itself, so every call gets the same empty answer.
    { matcher: "/store/meta/events", methods: ["POST"], middlewares: [PUBLIC_LIMITS.metaEvents] },
    {
      matcher: "/admin/redirects/import",
      methods: ["POST"],
      bodyParser: { sizeLimit: "1mb" },
      middlewares: [validateAndTransformBody(ImportRedirectsBody)],
    },
    // Library images travel as base64 JSON (the admin guard allows JSON only): up to 20 files of
    // 5 MB is about 135 MB, so the ceiling is per request and the admin sends one file at a time.
    {
      matcher: "/admin/media",
      methods: ["POST"],
      bodyParser: { sizeLimit: "30mb" },
      middlewares: [validateAndTransformBody(UploadMediaBody)],
    },
    // A theme logo (issue 357): one image of at most 2 MB, about 2.7 MB as base64.
    {
      matcher: "/admin/theme/logo",
      methods: ["POST"],
      bodyParser: { sizeLimit: "4mb" },
      middlewares: [validateAndTransformBody(UploadThemeLogoBody)],
    },
    // A payment method's logo (issue 1115): the same limits as a theme logo.
    {
      matcher: "/admin/settings/payments/logo",
      methods: ["POST"],
      bodyParser: { sizeLimit: "4mb" },
      middlewares: [validateAndTransformBody(UploadPaymentLogoBody)],
    },
    {
      matcher: "/admin/products/:id/documents",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetProductDocumentsBody)],
    },
    {
      matcher: "/admin/media/attach",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(AttachMediaBody)],
    },
    {
      matcher: "/admin/media/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateMediaBody)],
    },
    {
      matcher: "/admin/filter-pages",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateFilterPageBody)],
    },
    {
      matcher: "/admin/filter-pages/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateFilterPageBody)],
    },
    {
      matcher: "/admin/comparisons",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateComparisonBody)],
    },
    {
      matcher: "/admin/comparisons/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateComparisonBody)],
    },
    {
      matcher: "/admin/products/:id/attributes",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetProductAttributesBody)],
    },
    {
      matcher: "/admin/spec-import",
      methods: ["POST"],
      bodyParser: { sizeLimit: "2mb" },
      middlewares: [validateAndTransformBody(SpecImportBody)],
    },
    {
      matcher: "/admin/categories/:id/attributes",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateCategoryFacetBody), categoryWrite],
    },
    {
      matcher: "/admin/attributes/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateAttributeBody)],
    },
    // A new product's brand (issue 2318): POST /admin/products {additional_data: {brand_id}}.
    {
      matcher: "/admin/products",
      methods: ["POST"],
      additionalDataValidator: { brand_id: z.string().min(1).max(100).optional() },
    },
    // The product's brand (#299): POST /admin/products/:id {additional_data: {brand_id}}.
    // expected_updated_at: the stale-write check of issue 2325 (lib/product-stale-write.ts).
    {
      matcher: "/admin/products/:id",
      methods: ["POST"],
      additionalDataValidator: {
        brand_id: z.string().min(1).max(100).nullable().optional(),
        expected_updated_at: z.string().datetime({ offset: true }).optional(),
      },
    },
    {
      matcher: "/admin/staff/invites",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateStaffInviteBody)],
    },
    { matcher: "/admin/invites", methods: ["GET"], middlewares: [hideInviteToken] },
    { matcher: "/admin/invites/:id", methods: ["GET"], middlewares: [hideInviteToken] },
    {
      matcher: "/admin/invites/:id/resend",
      methods: ["POST"],
      middlewares: [inviteWriteGuard, hideInviteToken],
    },
    // Without staff.manage: only the invites the role may send (lib/staff/invite-write-guard.ts).
    { matcher: "/admin/invites/:id", methods: ["DELETE"], middlewares: [inviteWriteGuard] },
    // The new staff account always gets the invited email (the role is recorded per invite).
    { matcher: "/admin/invites/accept", methods: ["POST"], middlewares: [inviteEmailOnly] },
    {
      matcher: "/admin/variants/:id/pricing",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetPriceInfoBody)],
    },
    {
      matcher: "/admin/variants/:id/shop-price",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetShopPriceBody)],
    },
    {
      matcher: "/admin/variants/:id/quantity-prices",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetQuantityPricesBody)],
    },
    {
      matcher: "/admin/variants/:id/sale",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetSaleBody)],
    },
    {
      matcher: "/admin/variants/:id/sale-unit",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetSaleUnitBody)],
    },
    {
      matcher: "/admin/price-lists/:id/flash-deal",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetFlashDealBody)],
    },
    {
      matcher: "/admin/price-campaigns/preview",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CampaignPreviewBody)],
    },
    {
      matcher: "/admin/price-lists/:id/campaign",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(FillCampaignBody)],
    },
    {
      matcher: "/admin/variants/:id/cost",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetCostBody)],
    },
    {
      matcher: "/admin/integrations/:slug",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateConnectorBody)],
    },
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/shipments",
      methods: ["POST"],
      middlewares: [requireTrackingNumber, ...nextOrderStep(orderInPath), refuseWhileBooking],
    },
    {
      // Own orders only (#624): the route also checks the order's customer.
      matcher: "/store/orders/:id/tracking",
      methods: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    // The order of this browser's own cart, when the answer to "Place order" was lost (issue 1847).
    // Limited like the lookup: only failed tries count, 15 min: 30 per IP, 5 per cart, so a phone
    // cannot be guessed for a known cart; 24 h: 5 per phone. Before them 120 of any kind per IP.
    {
      matcher: "/store/orders/placed",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "order-placed-all", windowSec: 900, perIp: 120 }),
        rateLimit({
          name: "order-placed",
          windowSec: 900,
          perIp: 30,
          perIdentifier: 5,
          countStatuses: [400, 404],
          identifiers: (req) => [placedInput(req.body).cartId],
        }),
        rateLimit({
          name: "order-placed-phone",
          windowSec: 86400,
          perIp: 200,
          perIdentifier: 5,
          countStatuses: [400, 404],
          identifiers: (req) => [placedInput(req.body).phone],
        }),
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(PlacedOrderBody),
      ],
    },
    // Customer self-cancel (issue 1554): the order's customer, or a guest with the lookup's cancel
    // token; the route checks which and answers 404 to anyone else. 10 tries per IP in 15 min.
    {
      matcher: "/store/orders/:id/cancel",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "order-cancel", windowSec: 900, perIp: 10 }),
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(CancelOrderBody),
      ],
    },
    // Customer return request (issue 230): the order's signed-in customer only; the route
    // answers 404 to anyone else. 10 requests per IP in 15 min, like the self-cancel, and 5 per
    // customer in an hour whatever the address (after authenticate, which names the customer).
    {
      matcher: "/store/orders/:id/return-request",
      methods: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/orders/:id/return-request",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "order-return-request", windowSec: 900, perIp: 10 }),
        authenticate("customer", ["session", "bearer"]),
        perCustomer("order-return-request-customer", 5),
        validateAndTransformBody(ReturnRequestBody),
      ],
    },
    // One order: its customer, or whoever has the token handed out at checkout (security
    // review L3, src/lib/order-access.ts). Core shows it to anyone with the id.
    {
      matcher: "/store/orders/:id",
      methods: ["GET"],
      middlewares: [
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        ownOrderOnly,
        withOrderMetadata,
      ],
    },
    // Core order transfer and returns act on an order by id alone; the storefront uses neither
    // (security review H1, src/lib/order-route-guards.ts).
    {
      matcher: "/store/orders/:id/transfer/*",
      methods: ["POST"],
      middlewares: [refuseUnusedOrderRoute],
    },
    { matcher: "/store/returns", methods: ["POST"], middlewares: [refuseUnusedOrderRoute] },
    {
      // Staff cannot create a fulfilment between a customer cancel's check and its cancel (L1).
      matcher: "/admin/orders/:id/fulfillments",
      methods: ["POST"],
      middlewares: [
        dropServerParcelKeys,
        ...nextOrderStep(orderInPath),
        refuseUnnumbered(),
        refuseOpenChange,
        refuseQueuePackOfRefunded,
      ],
    },
    {
      matcher: "/admin/fulfillments",
      methods: ["POST"],
      middlewares: [checkLabels, dropServerParcelKeys],
    },
    ...["/admin/fulfillments/:id/shipment", "/admin/fulfillments/:id/cancel"].map((matcher) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [refuseUnusedOrderRoute],
    })),
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/cancel",
      methods: ["POST"],
      middlewares: [holdOrderLock(orderInPath), refuseCancelWhileBooking],
    },
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/not-arrived",
      methods: ["POST"],
      middlewares: [
        validateAndTransformBody(NotArrivedBody),
        holdOrderLock(orderInPath),
        refuseOpenChange,
      ],
    },
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/mark-as-delivered",
      methods: ["POST"],
      middlewares: nextOrderStep(orderInPath),
    },
    // The order of each reservation, for Medusa's "Order ID" column (issue 1779).
    { matcher: "/admin/reservations", methods: ["GET"], middlewares: [addReservationOrders] },
    // Packing takes stock at the location that holds the order's reservations (issue 1779). Runs
    // after the order lock above (same path, registered first).
    {
      matcher: "/admin/orders/:id/fulfillments",
      methods: ["POST"],
      middlewares: [packFromReservedLocation],
    },
    // Core's cancel, and handing the order to a guest, write first and then fail while a change
    // is open: refused before anything is written.
    {
      // The order's lock once per request, then the checks that need it.
      matcher: "/admin/orders/:id/cancel",
      methods: ["POST"],
      middlewares: [...nextOrderStep(orderInPath), refuseOpenChange, refuseCancelWithCapturedMoney],
    },
    {
      matcher: "/admin/orders/:id/transfer/guest",
      methods: ["POST"],
      middlewares: [...nextOrderStep(orderInPath), refuseOpenChange],
    },
    {
      matcher: "/admin/orders/:id/joined-account",
      methods: ["DELETE"],
      middlewares: [...nextOrderStep(orderInPath), refuseOpenChange],
    },
    {
      matcher: "/admin/payment-collections/:id/mark-as-paid",
      methods: ["POST"],
      middlewares: [
        holdOrderLock(orderOfPaymentCollection),
        refuseMoneyOnDraft,
        bookCapturesAround,
        refuseBeforeDelivery,
        refuseOtherAmount,
      ],
    },
    {
      matcher: "/admin/draft-orders/:id/payment-method",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(DraftPaymentMethodBody), holdOrderLock(orderInPath)],
    },
    {
      // A capture must not land between the customer's or the pickup hold's last check and the
      // cancel: money taken then would be on a cancelled order.
      matcher: "/admin/payments/:id/capture",
      methods: ["POST"],
      middlewares: [
        holdOrderLock(orderOfPayment),
        bookCapturesAround,
        refuseBeforeDelivery,
        refuseMoreThanCollected,
      ],
    },
    { matcher: "/admin/draft-orders", methods: ["POST"], middlewares: [dropServerOrderMetadata] },
    {
      matcher: "/admin/orders/:id/cash-collected",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CashCollectedBody), holdOrderLock(orderInPath)],
    },
    {
      matcher: "/admin/orders/:id/give-up-delivery",
      methods: ["POST"],
      middlewares: [
        validateAndTransformBody(GiveUpDeliveryBody),
        holdOrderLock(orderInPath),
        refuseOpenChange,
      ],
    },
    {
      matcher: "/admin/orders/:id/advance",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(AdvanceBody), holdOrderLock(orderInPath)],
    },
    {
      matcher: "/admin/orders/:id/late-cash",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(LateCashBody), holdOrderLock(orderInPath)],
    },
    {
      // Several orders at once (issue 499): the route takes each order's lock itself, in turn.
      matcher: "/admin/cod-cash",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(ReceiveCodCashBody)],
    },
    {
      // Can record a capture too, so the same lock; and only for a session of this order.
      matcher: "/admin/orders/:id/payment-sessions/authorize",
      methods: ["POST"],
      middlewares: [requireSessionOfOrder, holdOrderLock(orderInPath)],
    },
    // Whatever begins an order change runs alone per order (security review of PR 1680).
    ...["/admin/order-edits", "/admin/returns", "/admin/claims", "/admin/exchanges"].map(
      (matcher) => ({
        matcher,
        methods: ["POST" as const],
        middlewares: nextOrderStep(orderInBody),
      }),
    ),
    {
      matcher: "/admin/order-edits",
      methods: ["POST"],
      middlewares: [refuseUnnumbered(orderInBody)],
    },
    {
      matcher: "/admin/returns/:id/receive",
      methods: ["POST"],
      middlewares: nextOrderStep(orderOfReturn),
    },
    {
      // Takes the order's lock: no second `holdOrderLock` on this path or on `edit/confirm` below.
      // Two clicks make one order, and its delivery cannot change between the check and the
      // conversion (issue 1934). Around it one conversion at a time, so the second is checked after
      // the first has reserved (issue 1796). A key of its own: Medusa takes the products' stock
      // locks itself behind this, once per request.
      matcher: "/admin/draft-orders/:id/convert-to-order",
      methods: ["POST"],
      middlewares: [
        holdOrderLock(() => "draft-order-conversion"),
        ...nextOrderStep(orderInPath),
        refuseOpenChange,
        draftAmountsGuard,
        draftOrderStockGuard,
      ],
    },
    // Filling a change, or closing its form: under the lock, so that a first line is never lost to
    // a step that ends an empty change (issue 2087).
    ...(
      [
        [
          "/admin/order-edits/:id",
          [
            "items",
            "items/item/:item_id",
            "items/:action_id",
            "shipping-method",
            "shipping-method/:action_id",
            "request",
          ],
          ["", "items/:action_id", "shipping-method/:action_id"],
          orderInPath,
        ],
        [
          "/admin/draft-orders/:id/edit",
          [
            "items",
            "items/item/:item_id",
            "items/:action_id",
            "promotions",
            "shipping-methods",
            "shipping-methods/method/:method_id",
            "shipping-methods/:action_id",
            "request",
            "confirm",
          ],
          // Taking a coupon or the delivery off a draft adds a line to the change as well.
          [
            "",
            "items/:action_id",
            "promotions",
            "shipping-methods/method/:method_id",
            "shipping-methods/:action_id",
          ],
          orderInPath,
        ],
        [
          "/admin/returns/:id",
          ["", "request-items", "receive-items", "dismiss-items", "shipping-method"],
          ["request", "receive"],
          orderOfReturn,
          "return_id",
        ],
        [
          "/admin/claims/:id",
          ["claim-items", ...IN_AND_OUT],
          ["request"],
          orderOfClaim,
          "claim_id",
        ],
        ["/admin/exchanges/:id", IN_AND_OUT, ["request"], orderOfExchange, "exchange_id"],
      ] as const
    ).flatMap(([base, posts, deletes, orderOf, idField]) => {
      const at = (step: string) => (step ? `${base}/${step}` : base);
      const middlewares = stepOfOpenChange(orderOf, idField);
      return [
        ...posts.map((step) => ({ matcher: at(step), methods: ["POST" as const], middlewares })),
        ...deletes.map((step) => ({
          matcher: at(step),
          methods: ["DELETE" as const],
          middlewares,
        })),
      ];
    }),
    // No typed price below cost plus the minimum margin without the Owner's reason: while typing, and
    // at Confirm, which decides. After the steps above, so under the order's lock.
    ...["/admin/draft-orders/:id/edit", "/admin/order-edits/:id"].flatMap((edit) => [
      ...["items", ...CHANGED_ITEM_STEPS].map((step) => ({
        matcher: `${edit}/${step}`,
        methods: ["POST" as const],
        middlewares: [orderPriceTyped],
      })),
    ]),
    ...[
      "/admin/draft-orders/:id/edit/shipping-methods",
      "/admin/draft-orders/:id/edit/shipping-methods/:action_id",
      "/admin/draft-orders/:id/edit/shipping-methods/method/:method_id",
      "/admin/order-edits/:id/shipping-method",
      "/admin/order-edits/:id/shipping-method/:action_id",
    ].map((matcher) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [deliveryPriceTyped],
    })),
    {
      matcher: "/admin/draft-orders/:id/edit/confirm",
      methods: ["POST"],
      middlewares: [orderPricesConfirm],
    },
    { matcher: "/admin/draft-orders", methods: ["POST"], middlewares: [newOrderPrices] },
    // These change what the order owes. Medusa leaves a cash order without its open payment, or with
    // a wrong amount: put right before the answer, inside the lock (issue 1845).
    ...(
      [
        ["/admin/order-edits/:id/confirm", [...stepOfOpenChange(orderInPath), orderPricesConfirm]],
        ["/admin/returns/:id/request", stepOfOpenChange(orderOfReturn, "return_id")],
        ["/admin/returns/:id/receive/confirm", stepOfOpenChange(orderOfReturn, "return_id")],
        ["/admin/returns/:id/cancel", [holdOrderLock(orderOfReturn)]],
        ["/admin/claims/:id/request", stepOfOpenChange(orderOfClaim, "claim_id")],
        ["/admin/claims/:id/cancel", [holdOrderLock(orderOfClaim)]],
        ["/admin/exchanges/:id/request", stepOfOpenChange(orderOfExchange, "exchange_id")],
        ["/admin/exchanges/:id/cancel", [holdOrderLock(orderOfExchange)]],
      ] as const
    ).map(([matcher, before]) => ({
      matcher,
      methods: ["POST" as const],
      middlewares: [...before, keepCashOpenAfter],
    })),
    {
      // After the ones above, so that its price is added before the open payment is put right.
      matcher: "/admin/returns/:id/receive/confirm",
      methods: ["POST"],
      middlewares: [chargeArrivedAfter],
    },
    // The old product of an exchange or claim never comes back (issue 2003).
    ...(
      [
        ["not-coming", NotComingBody],
        ["not-charged", NotChargedBody],
      ] as const
    ).map(([step, body]) => ({
      matcher: `/admin/returns/:id/${step}`,
      methods: ["POST" as const],
      middlewares: [
        validateAndTransformBody(body),
        holdOrderLock(orderOfReturn),
        refuseOpenChange,
        keepCashOpenAfter,
      ],
    })),
    {
      matcher: "/admin/orders/:id/transfer",
      methods: ["POST"],
      middlewares: nextOrderStep(orderInPath),
    },
    {
      matcher: "/store/carts/:id/complete",
      methods: ["POST"],
      middlewares: [addOrderToken, stockBusyStatus],
    },
    {
      matcher: "/store/carts/:id/complete",
      methods: ["POST"],
      middlewares: [priceRefusalStatus],
    },
    // Guest order lookup by order number + phone (#710). Only failed tries count (400, 404).
    // 15 min: 30 per IP (shared mobile IPs) and 5 per order number, so a phone cannot be guessed
    // for a known order. 24 h: 5 per phone, so the (sequential) order numbers of a known phone
    // cannot be walked through from many IPs. Before both: 120 requests of any kind per IP in
    // 15 min, so right answers cannot be polled without limit either.
    {
      matcher: "/store/orders/lookup",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "order-lookup-all", windowSec: 900, perIp: 120 }),
        turnstile,
        rateLimit({
          name: "order-lookup",
          windowSec: 900,
          perIp: 30,
          perIdentifier: 5,
          countStatuses: [400, 404],
          identifiers: (req) => {
            // Issue 505: a courier tracking number is counted the same way ("t:" keeps it apart).
            const { displayId, trackingNumber } = lookupInput(req.body);
            // Its spellings share one counter, as the lookup finds them all.
            const tracking = trackingNumber && `t:${trackingNumber.toUpperCase()}`;
            return [displayId ? String(displayId) : tracking];
          },
        }),
        rateLimit({
          name: "order-lookup-phone",
          windowSec: 86400,
          perIp: 200,
          perIdentifier: 5,
          countStatuses: [400, 404],
          identifiers: (req) => [lookupInput(req.body).phone],
        }),
        validateAndTransformBody(OrderLookupBody),
      ],
    },
    {
      // Own orders only (#345): the route also checks the order's customer.
      matcher: "/store/orders/:id/invoice.pdf",
      methods: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/admin/demand/alerts/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateAlertBody)],
    },
    {
      matcher: "/admin/products/:id/stock-threshold",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(StockThresholdBody)],
    },
    // Stock count upload (#318): the sheet travels as CSV text, larger than the default 100 kB.
    {
      matcher: "/admin/stock-count/preview",
      methods: ["POST"],
      bodyParser: { sizeLimit: "2mb" },
      middlewares: [validateAndTransformBody(PreviewStockCountBody)],
    },
    {
      matcher: "/admin/stock-count/apply",
      methods: ["POST"],
      bodyParser: { sizeLimit: "2mb" },
      middlewares: [validateAndTransformBody(ApplyStockCountBody)],
    },
    {
      matcher: "/admin/demand/requests/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateRequestBody)],
    },
    // Staff quotations (#607): products and quantities only, priced live by the server.
    {
      matcher: "/admin/quotations",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateQuotationBody)],
    },
    {
      matcher: "/admin/quotations/:id/cancel",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CancelQuotationBody)],
    },
    // A quotation's share link (issue 1786): no body fields either.
    {
      matcher: "/admin/quotations/:id/share-link",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CancelQuotationBody)],
    },
    {
      matcher: "/admin/quotations/:id/share-link/withdraw",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CancelQuotationBody)],
    },
    {
      matcher: "/admin/demand/tickets/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateTicketBody)],
    },
    {
      matcher: "/admin/demand/leads/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateLeadBody)],
    },
    {
      matcher: "/admin/reviews/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(ModerateReviewBody)],
    },
    {
      matcher: "/admin/questions/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(AnswerQuestionBody)],
    },
    {
      matcher: "/admin/reviews/bulk/approve",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(BulkApproveReviewsBody)],
    },
    {
      matcher: "/admin/email-opt-outs",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(StopEmailsBody)],
    },
    {
      matcher: "/admin/review-blocks",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(BlockReviewAuthorBody)],
    },
    {
      matcher: "/store/products/:id/reviews",
      methods: ["GET"],
      middlewares: [reviewsOn],
    },
    {
      matcher: "/store/products/:id/reviews",
      methods: ["POST"],
      middlewares: [
        reviewsOn,
        reviewIpGuard,
        customerOnly,
        turnstile,
        validateAndTransformBody(StoreReviewBody),
        perCustomer("review", 10),
      ],
    },
    {
      matcher: "/store/products/:id/reviews/mine",
      methods: ["GET"],
      middlewares: [reviewsOn, customerOnly],
    },
    {
      matcher: "/store/products/:id/questions",
      methods: ["GET"],
      middlewares: [qnaOn],
    },
    {
      matcher: "/store/products/:id/questions",
      methods: ["POST"],
      middlewares: [
        qnaOn,
        reviewIpGuard,
        customerOnly,
        turnstile,
        validateAndTransformBody(StoreQuestionBody),
        perCustomer("question", 5),
      ],
    },
    // Public demand forms (#185, #186): a cheap per-IP cap on every POST (invalid ones too),
    // then no account needed (a signed-in customer is linked), validation, and per-IP and
    // per-contact limits on valid ones. Limits allow a shared mobile (CGNAT) IP.
    // Online gateways (#491): starting a payment calls the gateway, and the IPN route is public.
    {
      matcher: "/store/payment-collections/:id/payment-sessions",
      methods: ["POST"],
      middlewares: [
        showroomSessionGuard,
        gatewaySessionGuard,
        askBeforePaymentStart,
        refundOpenGuard,
        sessionStartData,
        priceRefusalStatus,
        cartPriceGuard,
        gatewayStockGuard,
        couponStartLimit,
        paymentFeeOnSession,
      ],
    },
    // Core's update of one payment session: the storefront does not use it, closed.
    {
      matcher: "/store/payment-collections/:id/payment-sessions/*",
      methods: ["POST"],
      middlewares: [refuseUnusedOrderRoute],
    },
    // Store pickup switch (issue 1434, Theme & layout `store_pickup`): while it is off the pickup
    // options are not listed and cannot be chosen, and "Pay at showroom" (above) is refused.
    { matcher: "/store/shipping-options", methods: ["GET"], middlewares: [hidePickupOptions] },
    {
      matcher: "/store/shipping-options/:id/calculate",
      methods: ["POST"],
      middlewares: [pickupShippingGuard],
    },
    {
      matcher: "/store/carts/:id/shipping-methods",
      methods: ["POST"],
      middlewares: [pickupShippingGuard],
    },
    {
      // Every provider name: Medusa takes it with or without its "pp_" prefix.
      matcher: "/hooks/payment/:provider",
      methods: ["POST"],
      middlewares: [
        webhookFailureAnswer,
        rateLimit({
          name: "payment-ipn",
          windowSec: 900,
          // A gateway may send every shop's notifications from a few addresses.
          perIp: 300,
          perIdentifier: 5,
          identifiers: (req) => {
            const ref = (req.body as { tran_id?: unknown } | undefined)?.tran_id;
            return [typeof ref === "string" ? ref.slice(0, 64) : null];
          },
        }),
      ],
    },
    // Contact page form (#248): per-IP cap first, then validation, then a tighter cap on valid
    // messages per IP and per reply address. Limits allow a shared mobile (CGNAT) IP.
    {
      matcher: "/store/contact",
      methods: ["POST"],
      // A 5 MB file is about 6.7 MB of base64, plus the message. The route still rejects
      // a decoded file over 5 MB with a clear message.
      bodyParser: { sizeLimit: "8mb" },
      middlewares: [
        contactIpGuard,
        contactFileIpGuard,
        turnstile,
        validateAndTransformBody(StoreContactMessage),
        rateLimit({
          name: "contact",
          windowSec: 3600,
          perIp: 10,
          perIdentifier: 3,
          identifiers: (req) => {
            const b = req.validatedBody as { email?: string; phone?: string };
            return [b.email, b.phone];
          },
        }),
      ],
    },
    {
      matcher: "/store/demand/alerts",
      methods: ["POST"],
      middlewares: [
        demandIpGuard,
        turnstileAcceptsReuse,
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(StoreCreateAlert),
        rateLimit({
          name: "demand-alert",
          windowSec: 600,
          perIp: 30,
          perIdentifier: 10,
          identifiers: (req) => {
            const b = req.validatedBody as { email?: string; phone?: string };
            return [b.email, b.phone];
          },
        }),
      ],
    },
    // Price alerts (issue 905): the same guards as "Notify me".
    {
      matcher: "/store/demand/price-alerts",
      methods: ["POST"],
      middlewares: [
        demandIpGuard,
        turnstile,
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(StoreCreatePriceAlert),
        rateLimit({
          name: "demand-price-alert",
          windowSec: 600,
          perIp: 30,
          perIdentifier: 10,
          identifiers: (req) => [(req.validatedBody as { email?: string }).email],
        }),
      ],
    },
    {
      matcher: "/store/demand/price-alerts/:id",
      methods: ["DELETE"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    // Wishlist (issue 196): signed in only; the routes read and change only the session
    // customer's own rows. Writes are limited per IP and per customer. 404 while the shop has
    // the wishlist off (Theme & layout, issue 1427); the saved items are kept.
    {
      matcher: "/store/customers/me/wishlist",
      methods: ["GET"],
      middlewares: [wishlistOn, authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/customers/me/wishlist",
      methods: ["POST"],
      middlewares: [
        wishlistOn,
        authenticate("customer", ["session", "bearer"]),
        validateAndTransformBody(StoreAddWishlist),
        rateLimit(wishlistLimit("wishlist-add")),
      ],
    },
    {
      matcher: "/store/customers/me/wishlist/:variant_id",
      methods: ["DELETE"],
      middlewares: [
        wishlistOn,
        authenticate("customer", ["session", "bearer"]),
        rateLimit(wishlistLimit("wishlist-remove")),
      ],
    },
    // The item's price-drop switch (issue 196): the price alert of issue 905 for the account.
    {
      matcher: "/store/customers/me/wishlist/:variant_id/price-alert",
      methods: ["POST"],
      middlewares: [
        wishlistOn,
        authenticate("customer", ["session", "bearer"]),
        validateAndTransformBody(StoreWatchWishlistPrice),
        rateLimit(wishlistLimit("wishlist-price-alert")),
      ],
    },
    {
      matcher: "/store/customers/me/wishlist/:variant_id/price-alert",
      methods: ["DELETE"],
      middlewares: [
        wishlistOn,
        authenticate("customer", ["session", "bearer"]),
        rateLimit(wishlistLimit("wishlist-price-alert")),
      ],
    },
    // Saved packages and quotations (issues 607, 225): signed in only; every route reads and
    // changes only the session customer's rows (another customer's id: 404). Packages are part
    // of the builders (404 while all are off, and per package while its own is) and every call
    // prices them, so the builder limits apply. Quotations stay readable while the builder is off; Accept checks the switch itself.
    {
      matcher: "/store/customers/me/packages",
      methods: ["GET"],
      middlewares: [
        anyBuilderOn,
        authenticate("customer", ["session", "bearer"]),
        builderBurst,
        builderLimit,
      ],
    },
    {
      matcher: "/store/customers/me/packages",
      methods: ["POST"],
      middlewares: [
        anyBuilderOn,
        authenticate("customer", ["session", "bearer"]),
        validateAndTransformBody(SavePackageBody),
        builderBurst,
        builderLimit,
        rateLimit(wishlistLimit("saved-package-write")),
      ],
    },
    {
      matcher: "/store/customers/me/packages/:id",
      methods: ["GET"],
      middlewares: [
        anyBuilderOn,
        authenticate("customer", ["session", "bearer"]),
        builderBurst,
        builderLimit,
      ],
    },
    {
      matcher: "/store/customers/me/packages/:id",
      methods: ["POST"],
      middlewares: [
        anyBuilderOn,
        authenticate("customer", ["session", "bearer"]),
        validateAndTransformBody(UpdatePackageBody),
        builderBurst,
        builderLimit,
        rateLimit(wishlistLimit("saved-package-write")),
      ],
    },
    {
      matcher: "/store/customers/me/packages/:id",
      methods: ["DELETE"],
      middlewares: [
        anyBuilderOn,
        authenticate("customer", ["session", "bearer"]),
        rateLimit(wishlistLimit("saved-package-write")),
      ],
    },
    {
      matcher: "/store/customers/me/packages/:id/quote",
      methods: ["POST"],
      middlewares: [
        anyBuilderOn,
        authenticate("customer", ["session", "bearer"]),
        validateAndTransformBody(QuotePackageBody),
        builderBurst,
        accountQuoteLimit,
      ],
    },
    {
      matcher: "/store/customers/me/quotations",
      methods: ["GET"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        rateLimit(wishlistLimit("quotation-read")),
      ],
    },
    {
      matcher: "/store/customers/me/quotations/:id",
      methods: ["GET"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        rateLimit(wishlistLimit("quotation-read")),
      ],
    },
    {
      matcher: "/store/customers/me/quotations/:id/pdf",
      methods: ["GET"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        rateLimit(wishlistLimit("quotation-pdf")),
      ],
    },
    {
      matcher: "/store/customers/me/quotations/:id/accept",
      methods: ["POST"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        withContact(demandIpGuard),
        withContact(turnstile),
        validateAndTransformBody(AcceptQuotationBody),
        cartIdOwnerGuard,
        withContact(demandRequestLimit),
        builderBurst,
        rateLimit(wishlistLimit("quotation-accept")),
      ],
    },
    // The customer's own alerts and requests (issue 925): signed in only; the routes filter on
    // the customer's id, and cancelling someone else's alert answers 404.
    {
      matcher: "/store/demand/alerts",
      methods: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/demand/alerts/:id",
      methods: ["DELETE"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/demand/requests",
      methods: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/demand/requests",
      methods: ["POST"],
      middlewares: [
        demandIpGuard,
        turnstileGrantsReuse,
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(StoreCreateRequest),
        demandRequestLimit,
      ],
    },
    // Customer phone + password login (#213, src/lib/phonepass.ts). Windows of 15 min; per-IP
    // limits are higher than per-number ones because many mobile users share one (CGNAT) IP.
    {
      matcher: "/auth/customer/phonepass/register",
      methods: ["POST"],
      middlewares: [
        rateLimit({
          name: "phonepass-register",
          windowSec: 900,
          perIp: 20,
          perIdentifier: 5,
          identifiers: bodyKey("phone"),
        }),
        turnstile,
        validateAndTransformBody(RegisterBody),
      ],
    },
    {
      // Login: only failed attempts (401) count; 5 per phone/email in 15 min, then 429.
      matcher: "/auth/customer/phonepass",
      methods: ["POST"],
      middlewares: [
        rateLimit({
          name: "phonepass-login",
          windowSec: 900,
          perIp: 30,
          perIdentifier: 5,
          countStatuses: [401],
          identifiers: bodyKey("identifier"),
        }),
        validateAndTransformBody(LoginBody),
        resolveLoginIdentifier,
        // Again on the account's number, so its phone and its email share one counter.
        rateLimit({
          name: "phonepass-login-account",
          windowSec: 900,
          perIp: 30,
          perIdentifier: 5,
          countStatuses: [401],
          identifiers: bodyKey("identifier"),
        }),
        finishResetAtSignIn,
      ],
    },
    {
      // Token refresh (security review of PR 1528, H1): a cap per address, so a stolen token
      // cannot be refreshed in a tight loop.
      matcher: "/auth/token/refresh",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "token-refresh", windowSec: 60, perIp: 30 }),
        refuseRevokedRefresh,
      ],
    },
    {
      // Core also logs in on GET, with a JSON body, past every limit above: refuse it.
      // (Customer emailpass is off: authMethodsPerActor in medusa-config.ts.)
      matcher: "/auth/customer/phonepass",
      methods: ["GET"],
      middlewares: [methodNotAllowed],
    },
    {
      matcher: "/auth/customer/emailpass",
      methods: ["GET"],
      middlewares: [methodNotAllowed],
    },
    // Google sign-in (#920). Only the storefront server calls these, over the Docker network
    // (Caddy does not pass /auth/customer/google* on the public API host). GET starts the
    // sign-in; POST is refused because core reads a `callback_url` from its body.
    {
      matcher: "/auth/customer/google",
      methods: ["GET"],
      middlewares: [rateLimit({ name: "google-start", windowSec: 900, perIp: 30 })],
    },
    {
      matcher: "/auth/customer/google",
      methods: ["POST"],
      middlewares: [methodNotAllowedPost],
    },
    {
      matcher: "/auth/customer/google/callback",
      methods: ["GET", "POST"],
      middlewares: [
        rateLimit({ name: "google-callback", windowSec: 900, perIp: 30, countStatuses: [401] }),
      ],
    },
    // Profile: connect or disconnect Google, and the ways to sign in (#920). Signed-in only.
    {
      // Connect Google, step 1 (issue 1557): the current password. A wrong one counts on the
      // account's sign-in failure counter, as on the password and email change.
      matcher: "/store/customers/me/google/connect-grant",
      methods: ["POST"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        rateLimit({
          name: "google-connect-grant",
          windowSec: 900,
          perIp: 30,
          perIdentifier: 10,
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        ...wrongPasswordLimit,
        validateAndTransformBody(ConnectGrantBody),
      ],
    },
    {
      matcher: "/store/customers/me/google/connect",
      methods: ["POST"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        rateLimit({ name: "google-connect", windowSec: 900, perIp: 30, countStatuses: [401] }),
        validateAndTransformBody(GoogleConnectBody),
      ],
    },
    {
      matcher: "/store/customers/me/google",
      methods: ["DELETE"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        rateLimit({ name: "google-disconnect", windowSec: 900, perIp: 30 }),
      ],
    },
    {
      matcher: "/store/customers/me/logins",
      methods: ["GET"],
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    // Customer password change and email change (issue 789).
    {
      matcher: "/store/customers/me/password",
      methods: ["POST"],
      middlewares: [
        customerOnly,
        rateLimit({
          name: "customer-password-change",
          windowSec: 900,
          perIp: 10,
          perIdentifier: 5,
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        ...wrongPasswordLimit,
        validateAndTransformBody(ChangePasswordBody),
      ],
    },
    {
      matcher: "/store/customers/me/email",
      methods: ["POST"],
      middlewares: [
        customerOnly,
        // Every attempt, whatever its answer: a cap on bursts.
        rateLimit({
          name: "customer-email-change",
          windowSec: 900,
          perIp: 10,
          perIdentifier: 10,
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        // Emails sent: 3 per customer in 15 minutes. Only a 200 counts, which is a link sent or,
        // with the same answer, the note to a taken address (issue 1557). A mistake that sends
        // nothing (the same address, a wrong password) does not use them up (issue 2113); wrong
        // passwords have their own limit below.
        rateLimit({
          name: "customer-email-change-sent",
          windowSec: 900,
          perIp: 10,
          perIdentifier: 3,
          countStatuses: [200],
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        ...wrongPasswordLimit,
        validateAndTransformBody(ChangeEmailBody),
      ],
    },
    // "Delete my account" as a request (issue 223). A wrong password counts as on the password
    // change; only new requests (201) count on the daily limit.
    {
      matcher: "/store/customers/me/deletion-request",
      methods: ["GET", "DELETE"],
      middlewares: [customerOnly],
    },
    {
      matcher: "/store/customers/me/deletion-request",
      methods: ["POST"],
      middlewares: [
        customerOnly,
        rateLimit({
          name: "customer-deletion-request",
          windowSec: 900,
          perIp: 10,
          perIdentifier: 5,
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        rateLimit({
          name: "customer-deletion-request-new",
          windowSec: 86_400,
          perIp: 20,
          perIdentifier: 3,
          countStatuses: [201],
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        ...wrongPasswordLimit,
        validateAndTransformBody(DeletionRequestBody),
      ],
    },
    // The confirmed flag of the account's email (issue 1588): read it, or ask for the link.
    {
      matcher: "/store/customers/me/email-confirmation",
      methods: ["GET"],
      middlewares: [customerOnly],
    },
    {
      matcher: "/store/customers/me/email-confirmation",
      methods: ["POST"],
      middlewares: [
        customerOnly,
        rateLimit({
          name: "customer-email-confirmation",
          windowSec: 900,
          perIp: 10,
          perIdentifier: 3,
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        validateAndTransformBody(RequestEmailConfirmationBody),
      ],
    },
    // Which review and alert emails the account's confirmed address gets (issue 1738).
    {
      matcher: "/store/customers/me/email-preferences",
      methods: ["GET"],
      middlewares: [customerOnly],
    },
    {
      matcher: "/store/customers/me/email-preferences",
      methods: ["POST"],
      middlewares: [
        customerOnly,
        rateLimit({
          name: "customer-email-preferences",
          windowSec: 900,
          perIp: 60,
          perIdentifier: 30,
          identifiers: (req) => [(req as AuthenticatedMedusaRequest).auth_context?.actor_id],
        }),
        validateAndTransformBody(EmailPreferenceBody),
      ],
    },
    // The stop link of those emails. Only refused tokens count: a mail provider presses the
    // unsubscribe button for many people from a few addresses, and those stops must get through.
    {
      matcher: "/store/email-opt-out",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "email-opt-out", windowSec: 60, perIp: 60, countStatuses: [400] }),
        validateAndTransformBody(EmailOptOutBody),
      ],
    },
    {
      // No sign-in needed (the link may be opened anywhere); when the same customer is signed in,
      // that browser gets a fresh token and stays signed in.
      matcher: "/store/customers/email-confirm",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "customer-email-confirm", windowSec: 900, perIp: 20 }),
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(ConfirmEmailBody),
      ],
    },
    {
      matcher: "/store/customers/google",
      methods: ["POST"],
      middlewares: [
        authenticate("customer", ["bearer"], { allowUnregistered: true }),
        rateLimit({ name: "google-customer", windowSec: 900, perIp: 30 }),
        validateAndTransformBody(GoogleCustomerBody),
      ],
    },
    // Staff login (security review L2): as for customers, only failed attempts (401) count.
    // Cloudflare Access stands in front of it in production unless ADMIN_ACCESS=off; then these
    // limits (and the per-IP ones, staffSignInLimits) are the lock.
    {
      matcher: "/auth/user/emailpass",
      methods: ["POST"],
      middlewares: [...staffEmailpassLimits, ...staffFailedLoginLimits, staffLoginLockout],
    },
    {
      // As for customers: core would also log in on GET with a JSON body, past the limit.
      matcher: "/auth/user/emailpass",
      methods: ["GET"],
      middlewares: [methodNotAllowed],
    },
    // The admin's second sign-in step (the token from above becomes its session cookie).
    { matcher: "/auth/session", methods: ["POST"], middlewares: staffSessionLimits },
    // The admin's "Forgot password" (#1417) emails a reset link: without Access in front anyone
    // could send them, so per IP and per email address, as for customers.
    {
      matcher: "/auth/user/emailpass/reset-password",
      methods: ["POST"],
      middlewares: [staffResetLimit, staffResetRequested],
    },
    // Creating a staff sign-in follows an invite, which an owner or manager sends.
    {
      matcher: "/auth/user/emailpass/register",
      methods: ["POST"],
      middlewares: [staffRegisterLimit, staffPasswordRules("register")],
    },
    // Setting a new password with the reset link: the staff password rules (issue 288) run
    // before core uses the link up.
    {
      matcher: "/auth/user/emailpass/update",
      methods: ["POST"],
      middlewares: [staffResetUpdateLimit, staffPasswordRules("update")],
    },
    // Two-factor enrolment and sign-in (Medusa 2.23 core MFA; Caddy passes them on admin. only).
    { matcher: "/auth/mfa/*", methods: ["POST", "DELETE"], middlewares: staffMfaLimits },
    // Refused with a clear message while Redis is down (src/lib/sign-in-redis.ts). Customers' own
    // sign-in with a mobile number and password does not need Redis and goes on.
    { matcher: "/auth/user/emailpass", methods: ["POST"], middlewares: [signInNeedsRedis] },
    { matcher: "/auth/session", methods: ["POST"], middlewares: [signInNeedsRedis] },
    { matcher: "/auth/mfa/*", methods: ["POST", "DELETE"], middlewares: [signInNeedsRedis] },
    { matcher: "/auth/customer/google", middlewares: [signInNeedsRedis] },
    { matcher: "/auth/customer/google/callback", middlewares: [signInNeedsRedis] },
    { matcher: "/auth/mfa/factors", methods: ["POST"], middlewares: [authenticatorName] },
    {
      matcher: "/auth/mfa/recovery-codes",
      methods: ["POST"],
      middlewares: [noNewRecoveryCodes],
    },
    {
      matcher: "/auth/mfa/factors/:id",
      methods: ["DELETE"],
      middlewares: [oldRecoveryCodesOut],
    },
    {
      matcher: "/auth/mfa/challenges/:id/verify",
      methods: ["POST"],
      middlewares: [staffTwoFactorLog],
    },
    { matcher: "/auth/verification/*", methods: ["POST"], middlewares: [staffVerificationLimit] },
    {
      matcher: "/auth/customer/phonepass/reset-password",
      methods: ["POST"],
      middlewares: [
        rateLimit({
          name: "phonepass-reset",
          windowSec: 900,
          perIp: 10,
          perIdentifier: 3,
          identifiers: bodyKey("identifier"),
        }),
        turnstile,
        validateAndTransformBody(ResetBody),
      ],
    },
    {
      matcher: "/auth/customer/phonepass/update",
      methods: ["POST"],
      middlewares: [
        rateLimit({ name: "phonepass-update", windowSec: 900, perIp: 10 }),
        validateAndTransformBody(UpdateBody),
        tokenFromBody,
        // A reset also signs out the customer's other logins, e.g. Google (issue 1557), and ends
        // a pending email change.
        finishAfterReset,
      ],
    },
    // One account per mobile number; a phonepass customer's phone is their login.
    {
      matcher: "/store/customers",
      methods: ["POST"],
      middlewares: [
        authenticate("customer", ["session", "bearer"], { allowUnregistered: true }),
        // Limit on POST /store/customers (issue 2164): every request counts, per login and per
        // address, whatever the answer. The address number is the register call's.
        rateLimit({
          name: "customer-create",
          windowSec: 900,
          perIp: 20,
          perIdentifier: 10,
          identifiers: (req) => [
            (req as { auth_context?: { auth_identity_id?: string } }).auth_context
              ?.auth_identity_id,
          ],
        }),
        refuseGoogleSelfCreate,
        limitAddressTexts,
        customerPhoneGuard,
      ],
    },
    {
      matcher: "/store/customers/me/addresses*",
      methods: ["POST"],
      middlewares: [limitAddressTexts],
    },
    {
      matcher: "/store/customers/me",
      methods: ["POST"],
      middlewares: [
        authenticate("customer", ["session", "bearer"]),
        limitAddressTexts,
        customerPhoneGuard,
      ],
    },
    {
      matcher: "/admin/orders/:id/cod-call",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CodCallBody)],
    },
    {
      matcher: "/admin/orders/:id/notes",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(StaffNoteBody)],
    },
    {
      matcher: "/admin/returns/:id/notice",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(ReturnNoticeBody)],
    },
    {
      matcher: "/admin/orders/:id/tracking",
      methods: ["POST"],
      middlewares: [
        validateAndTransformBody(OrderTrackingBody),
        refuseUnnumbered(orderInPath, marksPacked),
      ],
    },
    {
      matcher: "/admin/orders/:id",
      methods: ["POST"],
      middlewares: [
        normalEmailBody,
        guardServerOrderMetadata,
        holdOrderMetadataLock,
        refuseUnnumbered(orderInPath, marksPickupReady),
      ],
    },
    {
      matcher: "/admin/draft-orders/:id",
      methods: ["POST"],
      middlewares: [guardServerOrderMetadata, holdOrderMetadataLock],
    },
    // A delivery fee changed on the shipping-option screen shows on the storefront at once
    // (issue 1544: the product page's delivery card and home banner copy read the `settings` tag).
    {
      matcher: "/admin/shipping-options",
      methods: ["POST"],
      middlewares: [
        requireDeliveryPrice,
        keepProductsDeliverable("new"),
        revalidateSettingsAfterWrite,
      ],
    },
    {
      matcher: "/admin/shipping-options/:id",
      methods: ["POST"],
      middlewares: [requireDeliveryPrice],
    },
    {
      matcher: "/admin/shipping-options/:id",
      methods: ["POST", "DELETE"],
      middlewares: [keepProductsDeliverable("option"), revalidateSettingsAfterWrite],
    },
    {
      matcher: "/admin/shipping-options/:id/rules/batch",
      methods: ["POST"],
      middlewares: [keepProductsDeliverable("rules")],
    },
    {
      matcher: "/admin/shipping-option-types/:id",
      methods: ["POST", "DELETE"],
      middlewares: [keepProductsDeliverable("type")],
    },
    // Deleting one of these deletes its delivery options too (issue 1876). A stock location with
    // delivery options is refused by its own route (issue 2027).
    {
      matcher: "/admin/fulfillment-sets/:id/service-zones/:zone_id",
      methods: ["DELETE"],
      middlewares: [keepProductsDeliverable("zone")],
    },
    {
      matcher: "/admin/fulfillment-sets/:id",
      methods: ["DELETE"],
      middlewares: [keepProductsDeliverable("set")],
    },
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/courier-booking",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CourierBookingBody)],
    },
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/courier-booking/cancel",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CourierCancelBody)],
    },
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/events",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(ParcelEventBody)],
    },
    {
      matcher: "/admin/courier-bookings",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CourierBulkBody)],
    },
    // Courier status callbacks: requests without the courier's secret are counted tightly, and
    // every call is capped per courier and address (CALLBACK_RATE_LIMITS).
    {
      matcher: "/hooks/couriers/:courier",
      methods: ["POST"],
      bodyParser: { sizeLimit: "16kb" },
      middlewares: [hideCallbackQuery, ...CALLBACK_RATE_LIMITS.map(rateLimit)],
    },
    // Order list: guests without a customer record show their name and phone (#801).
    { matcher: "/admin/orders", methods: ["GET"], middlewares: [addGuestCustomer] },
    // Manual courier name for the shipment hook (workflows/hooks/shipment-courier.ts, #624).
    {
      matcher: "/admin/orders/:id/fulfillments/:fulfillment_id/shipments",
      methods: ["POST"],
      additionalDataValidator: {
        courier: z.string().trim().max(60).optional(),
        // Own delivery only: who carries it. Staff see it, customers never do.
        carried_by: z.string().trim().max(60).optional(),
        // Own delivery while a courier may still hold a parcel: staff looked on its portal.
        checked: z.boolean().optional(),
      },
    },
    // A registered customer's cart answers only that customer (src/lib/cart-owner.ts): every cart
    // route, and the payment and shipping-option routes that work on a cart.
    // No answer shows how a coupon is kept for an open payment (issue 1814).
    { matcher: "/store/carts*", middlewares: [hideMark] },
    { matcher: "/store/payment-collections*", middlewares: [hideMark] },
    { matcher: "/admin/promotions*", methods: ["POST"], middlewares: [refuseMarkedCode] },
    // A payment that failed is asked about once more, before the guard reads whether one is
    // open: no `methods` here, or the guard runs first.
    // The marks must stay above "/store/carts/:id/*", and "/store/carts/:id" needs its
    // `methods`: without them it would also match, and run before, everything below it.
    { matcher: "/store/carts/:id/renew", middlewares: [markCartRenew] },
    {
      matcher: "/store/carts/:id/complete",
      middlewares: [reopenBeforeComplete, markCartComplete],
    },
    { matcher: "/store/carts/:id/cancel-payment", middlewares: [markCartCancelPayment] },
    { matcher: "/store/carts/:id/customer", middlewares: [markCartCustomer] },
    { matcher: "/store/carts/:id/*", middlewares: [cartOwnerGuard] },
    { matcher: "/store/carts/:id/open-payment", methods: ["GET"], middlewares: [openPaymentLimit] },
    {
      matcher: "/store/carts/:id/complete",
      methods: ["POST"],
      middlewares: [freeCartOfDeadLinks],
    },
    {
      matcher: "/store/carts/:id",
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      middlewares: [markCartRead, cartOwnerGuard],
    },
    {
      matcher: "/store/carts/:id/renew",
      methods: ["POST"],
      middlewares: [PUBLIC_LIMITS.cartCreate],
    },
    { matcher: "/store/payment-collections", middlewares: [cartIdOwnerGuard] },
    { matcher: "/store/payment-collections/:id/*", middlewares: [collectionOwnerGuard] },
    { matcher: "/store/shipping-options", middlewares: [cartIdOwnerGuard] },
    {
      matcher: "/store/shipping-options/:id/calculate",
      middlewares: [markCartQuestion, cartIdOwnerGuard],
    },
    // Customers never see staff metadata (COD call notes …) on their orders: allowlist only.
    // Shoppers may set only locale and note on a cart; it becomes the order's metadata (#720).
    // A coupon code reaches a cart only through the rate-limited coupon route (issue 912).
    {
      matcher: "/store/carts",
      methods: ["POST"],
      middlewares: [
        PUBLIC_LIMITS.cartCreate,
        limitAddressTexts,
        cartMetadataAllowlist,
        dropPromoCodes,
        stripPackageMetadata,
      ],
    },
    {
      matcher: "/store/products/:id/quantity-prices",
      methods: ["GET"],
      middlewares: [PUBLIC_LIMITS.quantityPrices],
    },
    {
      matcher: "/store/products/:id/price-history",
      methods: ["GET"],
      middlewares: [PUBLIC_LIMITS.priceHistory],
    },
    { matcher: "/store/filter-pages", methods: ["GET"], middlewares: [PUBLIC_LIMITS.filterPages] },
    // "X vs Y" pages (issue 194): read by the storefront server, like the filter pages.
    { matcher: "/store/comparisons", methods: ["GET"], middlewares: [PUBLIC_LIMITS.filterPages] },
    // Brand hub best-sellers (issue 165): read by the storefront server, cached for an hour.
    {
      matcher: "/store/brands/:handle/best-sellers",
      methods: ["GET"],
      middlewares: [PUBLIC_LIMITS.filterPages],
    },
    {
      matcher: "/store/filter-pages/resolve",
      methods: ["GET"],
      middlewares: [PUBLIC_LIMITS.filterPages],
    },
    {
      matcher: "/store/carts/:id",
      methods: ["POST"],
      middlewares: [limitAddressTexts, cartMetadataAllowlist, dropPromoCodes],
    },
    { matcher: "/store/carts/:id/promotions", middlewares: [coreCartPromotionsClosed] },
    // Builder packages in the cart (#594): added priced by the server, removed as a whole; a
    // package's line cannot be changed or removed alone, nor can a shopper fake one.
    {
      matcher: "/store/carts/:id/packages",
      methods: ["POST"],
      middlewares: [
        packageBuilderOn,
        builderBurst,
        builderLimit,
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        // A contact makes a product request: the same limits and bot check as its own form.
        withContact(demandIpGuard),
        withContact(turnstile),
        validateAndTransformBody(AddPackageBody),
        withContact(demandRequestLimit),
      ],
    },
    // Removing a package is NOT behind `builderOn` on purpose: once the builder is switched off,
    // carts must still be able to drop a package they hold. It is rate-limited like the builder.
    {
      matcher: "/store/carts/:id/packages/:package_id",
      methods: ["DELETE"],
      middlewares: [builderBurst],
    },
    {
      matcher: "/store/carts/:id/line-items",
      methods: ["POST"],
      middlewares: [stripPackageMetadata],
    },
    {
      matcher: "/store/carts/:id/line-items/:line_id",
      methods: ["POST", "DELETE"],
      middlewares: [packageLineGuard, stripPackageMetadata],
    },
    {
      matcher: "/store/carts/:id/coupon",
      methods: ["POST"],
      middlewares: [couponLimit, validateAndTransformBody(ApplyCouponBody)],
    },
    {
      matcher: "/store/carts/:id/prices",
      methods: ["POST"],
      middlewares: [PUBLIC_LIMITS.cartPrices, validateAndTransformBody(CartPricesBody)],
    },
    // `sale_unit` on every order line (issue 840), from the line's saved `metadata.sale_unit`,
    // which the metadata filter lets through.
    { matcher: "/store/orders", middlewares: [stripPrivateOrderMetadata, addStoreSaleUnits] },
    { matcher: "/store/orders/*", middlewares: [stripPrivateOrderMetadata, addStoreSaleUnits] },
    {
      matcher: "/store/customers/me/orders",
      middlewares: [stripPrivateOrderMetadata, addStoreSaleUnits],
    },
    {
      matcher: "/store/customers/me/orders/*",
      middlewares: [stripPrivateOrderMetadata, addStoreSaleUnits],
    },
    // How each cart line is sold (issue 840): `sale_unit` on every line.
    { matcher: "/store/carts", middlewares: [addStoreSaleUnits] },
    { matcher: "/store/carts/*", middlewares: [addStoreSaleUnits] },
    // Stock state instead of the exact quantity (#182); how each variant is sold (issue 840).
    {
      matcher: "/store/products",
      methods: ["GET"],
      middlewares: [addLinkedFields, addStoreSaleUnits, addStoreStock],
    },
    {
      matcher: "/store/products/:id",
      methods: ["GET"],
      middlewares: [addLinkedFields, addStoreSaleUnits, addStoreStock],
    },
  ],
});
