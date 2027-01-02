import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  type WorkflowData,
} from "@medusajs/framework/workflows-sdk";
import {
  getOrdersListWorkflow,
  notifyOnFailureStep,
  sendNotificationsStep,
  useRemoteQueryStep,
} from "@medusajs/medusa/core-flows";
import { realOrderNumber } from "../../lib/order-number";
import { addPaid, type PaidOrder } from "../../lib/order-paid";
import { csvCell, dhakaTime } from "../../lib/order-queue";
import { deletePrivateFiles, listPrivateFiles } from "../../lib/private-files";

// The file of the order list's Export button (issue 2524). Medusa's own export works the payment
// status out inside its step, from the payment collections (see lib/order-paid.ts). Same columns as
// Medusa's file, and "Paid too much". The file holds customers' data, so the job
// `delete-private-files` deletes it after KEPT_DAYS.

type Input = { filter: Record<string, unknown>; to: string };
type Person = Record<"first_name" | "last_name" | "email" | "id", string | null>;
type Row = PaidOrder & {
  display_id: number;
  status: string;
  created_at: string | Date;
  customer?: Person | null;
  shipping_address?: Record<string, string | null> | null;
  region_id: string | null;
  fulfillment_status?: string;
  currency_code: string;
} & Record<"subtotal" | "shipping_total" | "discount_total" | "tax_total" | "total", number>;

const FIELDS = [
  "id",
  "display_id",
  "status",
  "created_at",
  "region_id",
  "currency_code",
  "subtotal",
  "shipping_total",
  "discount_total",
  "tax_total",
  "total",
  "customer.id",
  "customer.first_name",
  "customer.last_name",
  "customer.email",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.country_code",
  "shipping_address.city",
  "shipping_address.postal_code",
];

const COLUMNS: [string, (o: Row) => string | number | null | undefined][] = [
  ["Order_ID", (o) => o.id],
  ["Display_ID", (o) => realOrderNumber(o.display_id)],
  ["Order status", (o) => o.status],
  ["Date", (o) => dhakaTime.format(new Date(o.created_at))],
  ["Customer First name", (o) => o.customer?.first_name],
  ["Customer Last name", (o) => o.customer?.last_name],
  ["Customer Email", (o) => o.customer?.email],
  ["Customer ID", (o) => o.customer?.id],
  ["Shipping Address 1", (o) => o.shipping_address?.address_1],
  ["Shipping Address 2", (o) => o.shipping_address?.address_2],
  ["Shipping Country Code", (o) => o.shipping_address?.country_code],
  ["Shipping City", (o) => o.shipping_address?.city],
  ["Shipping Postal Code", (o) => o.shipping_address?.postal_code],
  ["Shipping Region ID", (o) => o.region_id],
  ["Fulfillment Status", (o) => o.fulfillment_status],
  ["Payment Status", (o) => o.payment_status],
  ["Paid too much", (o) => o.paid_too_much ?? 0],
  ["Subtotal", (o) => Number(o.subtotal)],
  ["Shipping Total", (o) => Number(o.shipping_total)],
  ["Discount Total", (o) => Number(o.discount_total)],
  ["Tax Total", (o) => Number(o.tax_total)],
  ["Total", (o) => Number(o.total)],
  ["Currency Code", (o) => o.currency_code],
];

const KEPT_DAYS = 7;

/** Orders read at once: a file of any size takes the memory of one batch. */
const BATCH = 50;

/**
 * The file in parts, oldest order first: an order placed meanwhile comes at the end. Each part goes
 * on after the last order, not after a number of them: one that no longer fits the filter does not
 * push another one out.
 */
async function* csv(container: MedusaContainer, filter: Input["filter"]) {
  // The mark at the start makes Excel read Bangla names.
  yield `\uFEFF${COLUMNS.map(([name]) => csvCell(name)).join(",")}\r\n`;
  for (let after = ""; ;) {
    const { result } = await getOrdersListWorkflow(container).run({
      input: {
        fields: FIELDS,
        variables: {
          filters: {
            status: { $ne: "draft" },
            ...filter,
            is_draft_order: false,
            // Medusa reads the search text (`q`) at the top only, so that the rest stays there.
            $and: [...((filter.$and as object[] | undefined) ?? []), { id: { $gt: after } }],
          },
          order: { id: "ASC" },
          skip: 0,
          take: BATCH,
        },
      },
    });
    const { rows } = result as unknown as { rows: Row[] };
    if (!rows.length) return;
    await addPaid(container, rows);
    yield rows
      .map((o) => `${COLUMNS.map(([, value]) => csvCell(value(o) ?? null)).join(",")}\r\n`)
      .join("");
    if (rows.length < BATCH) return;
    after = rows.at(-1)!.id;
  }
}

const exportOrdersCsvStep = createStep(
  "export-orders-csv",
  async ({ filter }: Input, { container }) => {
    const files = container.resolve(Modules.FILE);
    // "order-exports" in the name keeps the file private and for `customers.export` only
    // (modules/file-r2, lib/rbac/route-table.ts fileNeed).
    const filename = `${Date.now()}-order-exports.csv`;
    const { writeStream, promise, fileKey } = await files.getUploadStream({
      filename,
      mimeType: "text/csv",
    });
    try {
      // Before the first order is in it: also a file that a restart of the server leaves half made goes.
      await listPrivateFiles(
        container.resolve(ContainerRegistrationKeys.PG_CONNECTION),
        [fileKey],
        new Date(Date.now() + KEPT_DAYS * 24 * 60 * 60 * 1000),
      );
      await Promise.all([pipeline(Readable.from(csv(container, filter)), writeStream), promise]);
    } catch (error) {
      // No half file with customers' addresses stays behind.
      await deletePrivateFiles(container, [fileKey]);
      throw error;
    }
    return new StepResponse({ id: fileKey, filename }, fileKey);
  },
  async (fileKey, { container }) => {
    if (fileKey) await deletePrivateFiles(container, [fileKey]);
  },
);

const notice = (to: string, data: Record<string, unknown>) => [
  { to, channel: "feed", template: "admin-ui", data: { title: "Order export", ...data } },
];

/** As Medusa's `export-orders`: the file is made in the background, then who asked gets a notice. */
export const exportOrdersCsvWorkflow = createWorkflow(
  "export-orders-with-payment-status",
  (input: WorkflowData<Input>) => {
    // First, unlike in Medusa's: only a step that ran before the failure can tell of it.
    notifyOnFailureStep(
      transform({ input }, (d) =>
        notice(d.input.to, {
          description:
            "The order file could not be made, so there is nothing to download. Wait a few minutes and press Export again. Does it fail again? Tell the Owner. / অর্ডারের ফাইলটি তৈরি করা যায়নি, তাই ডাউনলোড করার কিছু নেই। কয়েক মিনিট পরে আবার Export চাপুন। আবারও না হলে মালিককে জানান।",
        }),
      ),
    );
    const file = exportOrdersCsvStep(input).config({ async: true, backgroundExecution: true });
    const details = useRemoteQueryStep({
      fields: ["id", "url"],
      entry_point: "file",
      variables: { id: file.id },
      list: false,
    });
    sendNotificationsStep(
      transform({ input, file, details }, (d) =>
        notice(d.input.to, {
          description: `The order file is ready. You can download it for ${KEPT_DAYS} days. It holds customers' names, addresses and emails: keep it private and delete it when you finish. / অর্ডারের ফাইলটি তৈরি হয়েছে। ${KEPT_DAYS} দিন পর্যন্ত নামানো যাবে। এতে গ্রাহকের নাম, ঠিকানা ও ইমেইল আছে: কাউকে দেবেন না, কাজ শেষে মুছে ফেলুন।`,
          file: { filename: d.file.filename, url: d.details.url, mimeType: "text/csv" },
        }),
      ),
    );
  },
);
