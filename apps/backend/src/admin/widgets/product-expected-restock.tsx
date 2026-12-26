import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import {
  Badge,
  Button,
  Container,
  Heading,
  Input,
  Label,
  Select,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Help } from "../components/notices";
import { shortDay } from "../lib/dates";
import {
  dayIso,
  dhakaToday,
  restockDate,
  restockError,
  restockQuantity,
  splitRestocks,
  type ExpectedRestock,
} from "../lib/expected-restock";
import { useLang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost } from "../lib/sdk";
import { NOT_SOLD, type StockByLocation } from "../lib/stock-by-location";

type Variant = { id: string; title: string | null; sku: string | null; manage_inventory: boolean };
type Panel = { kind: "add" } | { kind: "edit" | "receive"; record: ExpectedRestock } | null;

const CANCEL: Pair = { en: "Cancel", bn: "বাতিল" };

/** Supplier and reference of a record on one line ("" when neither is set). */
const noteOf = (r: ExpectedRestock) => [r.supplier_name, r.reference].filter(Boolean).join(" · ");

/**
 * Expected restocks on the product page (issue 319): the purchases that are on their way for this
 * product. While an open record's date has not passed, the shop shows "Expected ~date" on the
 * sold-out product. Reads `GET /admin/expected-restocks` (`stock.view`); add, edit, cancel and
 * receive go to the same API (`stock.edit`; receiving also at the chosen location), which checks
 * the role, validates and writes the activity log. Receiving adds the units to the stock of the
 * chosen location and closes the record.
 */
const ProductExpectedRestockWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const visible = can("stock.view");
  const editable = can("stock.edit");
  const [panel, setPanel] = useState<Panel>(null);
  const [showClosed, setShowClosed] = useState(false);

  const list = useQuery({
    queryKey: ["expected-restocks", product.id],
    enabled: visible,
    queryFn: () =>
      apiGet<{ expected_restocks: ExpectedRestock[] }>("/admin/expected-restocks", {
        product_id: product.id,
        limit: 200,
      }),
  });
  const variantList = useQuery({
    queryKey: ["expected-restock-variants", product.id],
    enabled: visible,
    queryFn: () =>
      apiGet<{ variants: Variant[] }>(`/admin/products/${product.id}/variants`, {
        fields: "id,title,sku,manage_inventory",
        limit: 100,
      }),
  });
  // Every location, each marked `editable` when this staff member may change stock there.
  const locationList = useQuery({
    queryKey: ["expected-restock-locations"],
    enabled: panel?.kind === "receive",
    queryFn: () => apiGet<StockByLocation>("/admin/stock-by-location", { limit: 1 }),
  });

  const write = useMutation({
    mutationFn: (v: { path: string; body: Record<string, unknown>; done: Pair }) =>
      apiPost(v.path, v.body),
    onSuccess: (_data, v) => {
      toast.success(t(v.done));
      setPanel(null);
      // Medusa's own stock figures on this page, after a receive.
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
      return qc.invalidateQueries({ queryKey: ["expected-restocks", product.id] });
    },
    onError: (e) => {
      toast.error(t(restockError(e)));
      // The record may have been closed meanwhile, also by a try whose answer was lost.
      return qc.invalidateQueries({ queryKey: ["expected-restocks", product.id] });
    },
  });

  if (!visible) return null;

  const variants = variantList.data?.variants ?? [];
  const tracked = variants.filter((v) => v.manage_inventory);
  const variantName = (id: string) => {
    const v = variants.find((x) => x.id === id);
    if (!v) return "";
    // "Default" says nothing when it is the product's only variant.
    return variants.length === 1
      ? (v.sku ?? v.title ?? "")
      : [v.title, v.sku].filter(Boolean).join(" · ");
  };
  const { open, closed } = splitRestocks(list.data?.expected_restocks ?? []);
  const today = dhakaToday();
  const day = (d: string) => shortDay(dayIso(d), lang);

  const cancel = async (r: ExpectedRestock) => {
    const ok = await prompt({
      title: t({ en: "Cancel this expected restock?", bn: "এই আসন্ন স্টক বাতিল করবেন?" }),
      description: t({
        en: `${r.quantity} units expected on ${day(r.expected_date)}. The shop stops showing this date. Stock does not change.`,
        bn: `${day(r.expected_date)} তারিখে ${r.quantity}টি আসার কথা। দোকানে এই তারিখ আর দেখাবে না। স্টক বদলাবে না।`,
      }),
      confirmText: t({ en: "Cancel restock", bn: "বাতিল করুন" }),
      cancelText: t({ en: "Keep it", bn: "রেখে দিন" }),
    });
    if (ok) {
      write.mutate({
        path: `/admin/expected-restocks/${r.id}/cancel`,
        body: {},
        done: { en: "Expected restock cancelled", bn: "আসন্ন স্টক বাতিল হয়েছে" },
      });
    }
  };

  const receive = async (
    r: ExpectedRestock,
    quantity: number,
    location: { id: string; name: string },
  ) => {
    const ok = await prompt({
      title: t({ en: "Add to stock now?", bn: "এখনই স্টকে যোগ করবেন?" }),
      description: t({
        en: `${quantity} units will be added to the stock at ${location.name}. The record is closed as received.`,
        bn: `${location.name}-এর স্টকে ${quantity}টি যোগ হবে। রেকর্ডটি “স্টকে তোলা হয়েছে” হিসেবে বন্ধ হবে।`,
      }),
      confirmText: t({ en: "Add to stock", bn: "স্টকে যোগ করুন" }),
      cancelText: t(CANCEL),
      variant: "confirmation",
    });
    if (ok) {
      write.mutate({
        path: `/admin/expected-restocks/${r.id}/receive`,
        body: { location_id: location.id, quantity },
        done: { en: "Received: stock updated", bn: "স্টকে তোলা হয়েছে" },
      });
    }
  };

  return (
    <Container
      role="region"
      aria-labelledby="expected_restocks_heading"
      className="flex flex-col gap-y-3 px-6 py-4"
    >
      <div className="flex items-center justify-between gap-x-2">
        <Heading level="h2" id="expected_restocks_heading">
          {t({ en: "Expected restocks", bn: "আসন্ন স্টক" })}
        </Heading>
        {editable && tracked.length > 0 && panel?.kind !== "add" && (
          <Button size="small" variant="secondary" onClick={() => setPanel({ kind: "add" })}>
            {t({ en: "Add expected restock", bn: "আসন্ন স্টক যোগ করুন" })}
          </Button>
        )}
      </div>
      <Help
        en="Stock a supplier is due to deliver. While the product is sold out and the date has not passed, the shop shows “Expected around” this date."
        bn="সরবরাহকারীর কাছ থেকে যে স্টক আসার কথা। পণ্য স্টকে না থাকলে এবং তারিখ পার না হলে দোকানে দেখায় আনুমানিক কোন তারিখে আসবে।"
      />
      {variantList.isSuccess && tracked.length === 0 && (
        <Help
          en="This product's stock is not tracked, so no restock can be expected for it."
          bn="এই পণ্যের স্টক হিসাব রাখা হয় না, তাই এর জন্য আসন্ন স্টক যোগ করা যায় না।"
        />
      )}

      {panel?.kind === "add" && (
        <RestockForm
          variants={tracked.map((v) => ({ id: v.id, name: variantName(v.id) }))}
          today={today}
          busy={write.isPending}
          onClose={() => setPanel(null)}
          onSave={(body) =>
            write.mutate({
              path: "/admin/expected-restocks",
              body,
              done: { en: "Expected restock added", bn: "আসন্ন স্টক যোগ হয়েছে" },
            })
          }
        />
      )}

      {list.isError ? (
        <Text size="small" className="text-ui-fg-error">
          {t(restockError(list.error))}
        </Text>
      ) : open.length === 0 && list.isSuccess ? (
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "Nothing is expected for this product.",
            bn: "এই পণ্যের জন্য কোনো স্টক আসার কথা নেই।",
          })}
        </Text>
      ) : (
        <ul
          className="flex flex-col divide-y divide-ui-border-base"
          aria-label={t({ en: "Open expected restocks", bn: "যে স্টক আসা বাকি" })}
        >
          {open.map((r) => (
            <li key={r.id} className="flex flex-col gap-y-2 py-2">
              <div>
                <Text size="small" weight="plus">
                  {t({
                    en: `${r.quantity} units · ${day(r.expected_date)}`,
                    bn: `${r.quantity}টি · ${day(r.expected_date)}`,
                  })}
                </Text>
                <Text size="small" className="text-ui-fg-subtle">
                  {[variantName(r.variant_id), noteOf(r)].filter(Boolean).join(" · ")}
                </Text>
                {r.expected_date < today && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {t({
                      en: "The date has passed: the shop no longer shows it. Set a new date, receive it or cancel it.",
                      bn: "তারিখ পার হয়ে গেছে: দোকানে আর দেখাচ্ছে না। নতুন তারিখ দিন, স্টকে তুলুন অথবা বাতিল করুন।",
                    })}
                  </Text>
                )}
              </div>
              {editable && panel?.kind === "edit" && panel.record.id === r.id ? (
                <RestockForm
                  record={r}
                  today={today}
                  busy={write.isPending}
                  onClose={() => setPanel(null)}
                  onSave={(body) =>
                    write.mutate({
                      path: `/admin/expected-restocks/${r.id}`,
                      body,
                      done: { en: "Expected restock saved", bn: "আসন্ন স্টক সেভ হয়েছে" },
                    })
                  }
                />
              ) : editable && panel?.kind === "receive" && panel.record.id === r.id ? (
                <ReceiveForm
                  record={r}
                  locations={locationList.data?.locations.filter((l) => l.editable)}
                  failed={locationList.isError}
                  busy={write.isPending}
                  onClose={() => setPanel(null)}
                  onReceive={(quantity, location) => receive(r, quantity, location)}
                />
              ) : (
                editable && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => setPanel({ kind: "receive", record: r })}
                    >
                      {t({ en: "Receive", bn: "স্টকে তুলুন" })}
                    </Button>
                    <Button
                      size="small"
                      variant="transparent"
                      onClick={() => setPanel({ kind: "edit", record: r })}
                    >
                      {t({ en: "Edit", bn: "এডিট" })}
                    </Button>
                    <Button
                      size="small"
                      variant="transparent"
                      disabled={write.isPending}
                      onClick={() => cancel(r)}
                    >
                      {t(CANCEL)}
                    </Button>
                  </div>
                )
              )}
            </li>
          ))}
        </ul>
      )}

      {closed.length > 0 && (
        <div className="flex flex-col gap-y-1 border-t border-ui-border-base pt-2">
          <Button
            size="small"
            variant="transparent"
            className="self-start"
            aria-expanded={showClosed}
            onClick={() => setShowClosed(!showClosed)}
          >
            {t({
              en: `Received and cancelled (${closed.length})`,
              bn: `স্টকে তোলা ও বাতিল হওয়া (${closed.length})`,
            })}
          </Button>
          {showClosed && (
            <ul
              className="flex flex-col gap-y-2"
              aria-label={t({ en: "Received and cancelled", bn: "স্টকে তোলা ও বাতিল হওয়া" })}
            >
              {closed.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-x-2">
                  <Text size="small" className="text-ui-fg-subtle">
                    {[
                      t({
                        en: `${r.received_quantity ?? r.quantity} units · ${day(r.expected_date)}`,
                        bn: `${r.received_quantity ?? r.quantity}টি · ${day(r.expected_date)}`,
                      }),
                      variantName(r.variant_id),
                      noteOf(r),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  <Badge size="2xsmall" color={r.status === "received" ? "green" : "grey"}>
                    {r.status === "received"
                      ? t({ en: "Received", bn: "স্টকে তোলা হয়েছে" })
                      : t({ en: "Cancelled", bn: "বাতিল" })}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Container>
  );
};

/** Add (no `record`) or edit an open record. Only the changed fields of an edit are sent. */
function RestockForm({
  record,
  variants,
  today,
  busy,
  onSave,
  onClose,
}: {
  record?: ExpectedRestock;
  variants?: { id: string; name: string }[];
  today: string;
  busy: boolean;
  onSave: (body: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const { t } = useLang();
  const [variantId, setVariantId] = useState(variants?.length === 1 ? variants[0]!.id : "");
  const [quantity, setQuantity] = useState(record ? String(record.quantity) : "");
  const [date, setDate] = useState(record?.expected_date ?? "");
  const [supplier, setSupplier] = useState(record?.supplier_name ?? "");
  const [reference, setReference] = useState(record?.reference ?? "");

  const qty = restockQuantity(quantity);
  // An unchanged date of an existing record is not sent, so a passed one does not block a fix.
  const dateKept = !!record && date === record.expected_date;
  const dateOk = dateKept || restockDate(date, today) !== null;
  const body: Record<string, unknown> = {};
  if (!record) body.variant_id = variantId;
  if (qty !== record?.quantity) body.quantity = qty;
  if (!dateKept) body.expected_date = date;
  if (supplier.trim() !== (record?.supplier_name ?? ""))
    body.supplier_name = supplier.trim() || null;
  if (reference.trim() !== (record?.reference ?? "")) body.reference = reference.trim() || null;
  const ready =
    qty !== null && dateOk && (record ? Object.keys(body).length > 0 : variantId !== "");
  const id = (name: string) => `expected_restock_${name}`;

  return (
    <form
      className="flex flex-col gap-y-2 rounded-md border border-ui-border-base p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSave(body);
      }}
    >
      {variants && (
        <div className="flex flex-col gap-y-1">
          <Label htmlFor={id("variant")}>{t({ en: "Variant", bn: "ভ্যারিয়েন্ট" })}</Label>
          <Select value={variantId} onValueChange={setVariantId}>
            <Select.Trigger id={id("variant")}>
              <Select.Value placeholder={t({ en: "Choose a variant", bn: "ভ্যারিয়েন্ট বেছে নিন" })} />
            </Select.Trigger>
            <Select.Content>
              {variants.map((v) => (
                <Select.Item key={v.id} value={v.id}>
                  {v.name}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
        </div>
      )}
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={id("quantity")}>{t({ en: "Quantity", bn: "পরিমাণ" })}</Label>
        <Input
          id={id("quantity")}
          type="number"
          min={1}
          step={1}
          value={quantity}
          aria-invalid={quantity !== "" && qty === null}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={id("date")}>{t({ en: "Expected date", bn: "আসার তারিখ" })}</Label>
        <Input
          id={id("date")}
          type="date"
          // A kept date may have passed: with `min` the browser would refuse the whole form.
          min={dateKept ? undefined : today}
          value={date}
          aria-invalid={date !== "" && !dateOk}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={id("supplier")}>
          {t({ en: "Supplier (optional)", bn: "সরবরাহকারী (ঐচ্ছিক)" })}
        </Label>
        <Input
          id={id("supplier")}
          maxLength={200}
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={id("reference")}>
          {t({ en: "Note or reference (optional)", bn: "নোট বা রেফারেন্স (ঐচ্ছিক)" })}
        </Label>
        <Input
          id={id("reference")}
          maxLength={100}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
      </div>
      {((quantity !== "" && qty === null) || (date !== "" && !dateOk)) && (
        <Text size="xsmall" className="text-ui-fg-error">
          {qty === null && quantity !== ""
            ? t({
                en: "Enter a whole number from 1 to 100,000.",
                bn: "1 থেকে 1,00,000 এর মধ্যে একটি পূর্ণ সংখ্যা লিখুন।",
              })
            : t({
                en: "The expected date cannot be in the past.",
                bn: "আসার তারিখ আজকের আগের হতে পারবে না।",
              })}
        </Text>
      )}
      <Help
        en="Only staff see the supplier, the note and the quantity. Customers see the date."
        bn="সরবরাহকারী, নোট ও পরিমাণ শুধু স্টাফ দেখেন। গ্রাহক শুধু তারিখ দেখেন।"
      />
      <div className="flex justify-end gap-x-2">
        <Button type="button" size="small" variant="secondary" onClick={onClose}>
          {t({ en: "Close", bn: "বন্ধ করুন" })}
        </Button>
        <Button type="submit" size="small" disabled={!ready} isLoading={busy}>
          {t({ en: "Save", bn: "সেভ করুন" })}
        </Button>
      </div>
    </form>
  );
}

/** Where the goods arrived and how many: the next step asks to confirm before stock changes. */
function ReceiveForm({
  record,
  locations,
  failed,
  busy,
  onReceive,
  onClose,
}: {
  record: ExpectedRestock;
  locations: { id: string; name: string; sells: boolean }[] | undefined;
  failed: boolean;
  busy: boolean;
  onReceive: (quantity: number, location: { id: string; name: string }) => void;
  onClose: () => void;
}) {
  const { t } = useLang();
  const [chosen, setChosen] = useState("");
  const [quantity, setQuantity] = useState(String(record.quantity));
  const qty = restockQuantity(quantity);
  // One usable location (staff limited to their own): nothing to choose.
  const locationId = chosen || (locations?.length === 1 ? locations[0]!.id : "");
  const location = locations?.find((l) => l.id === locationId);

  return (
    <form
      className="flex flex-col gap-y-2 rounded-md border border-ui-border-base p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (qty !== null && location) onReceive(qty, location);
      }}
    >
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="expected_restock_location">
          {t({ en: "Add to the stock at", bn: "যে লোকেশনের স্টকে যোগ হবে" })}
        </Label>
        <Select value={locationId} onValueChange={setChosen} disabled={!locations?.length}>
          <Select.Trigger id="expected_restock_location">
            <Select.Value placeholder={t({ en: "Choose a location", bn: "লোকেশন বেছে নিন" })} />
          </Select.Trigger>
          <Select.Content>
            {locations?.map((l) => (
              <Select.Item key={l.id} value={l.id}>
                {l.name}
                {!l.sells && ` (${t(NOT_SOLD)})`}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="expected_restock_received">
          {t({ en: "Units that arrived", bn: "যতগুলো এসেছে" })}
        </Label>
        <Input
          id="expected_restock_received"
          type="number"
          min={1}
          step={1}
          value={quantity}
          aria-invalid={qty === null}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </div>
      {failed && (
        <Text size="xsmall" className="text-ui-fg-error">
          {t({
            en: "The locations could not be loaded. Close and try again.",
            bn: "লোকেশনগুলো লোড করা যায়নি। বন্ধ করে আবার চেষ্টা করুন।",
          })}
        </Text>
      )}
      <div className="flex justify-end gap-x-2">
        <Button type="button" size="small" variant="secondary" onClick={onClose}>
          {t({ en: "Close", bn: "বন্ধ করুন" })}
        </Button>
        <Button type="submit" size="small" disabled={qty === null || !location} isLoading={busy}>
          {t({ en: "Receive", bn: "স্টকে তুলুন" })}
        </Button>
      </div>
    </form>
  );
}

export const config = defineWidgetConfig({ zone: "product.details.side.after" });

export default ProductExpectedRestockWidget;
