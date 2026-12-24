import { Button, Drawer, Input, Label, Select, Text, Textarea, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";
import { NOT_SOLD, transferQuantity, type StockRow } from "../lib/stock-by-location";

type Place = { id: string; name: string; editable?: boolean; sells?: boolean };

/**
 * "Transfer" on a row of Stock by location (issue 317): moves units of the product from one
 * location to another through POST /admin/stock-transfers (`stock.edit`). The source is a
 * location shown on the page where this staff member may change stock and the product has
 * units that can be sold; the destination is any other location. The server checks the role,
 * the location and the quantity again, and writes the transfer to the activity log. Nothing is
 * drawn for a role that cannot change stock, for a kit, or when there is nothing to move.
 */
export function TransferStock({ row, locations }: { row: StockRow; locations: Place[] }) {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  // One per transfer. Kept after an error, because the transfer may have gone through: trying
  // again then moves nothing a second time. A closed drawer is a new transfer.
  const [id, setId] = useState(() => crypto.randomUUID());
  // Every location is a possible destination, also those this staff member is not shown.
  const all = useQuery({
    queryKey: ["stock-transfer-locations"],
    queryFn: () =>
      apiGet<{ stock_locations: Place[] }>("/admin/stock-locations", {
        fields: "id,name",
        order: "name",
        limit: 200,
      }),
    enabled: open,
    staleTime: 60_000,
  });
  const free = (id: string) => {
    const level = row.levels[id];
    return level ? level.stocked - level.reserved : 0;
  };
  const sources = locations.filter((l) => l.editable !== false && free(l.id) > 0);
  const source = sources.find((l) => l.id === from) ?? sources[0];
  const targets = (all.data?.stock_locations ?? []).filter((l) => l.id !== source?.id);
  const notSold = (id: string) => locations.find((l) => l.id === id)?.sells === false;
  const quantity = source ? transferQuantity(text, free(source.id)) : null;
  const name = row.sku || row.product_title;

  const show = (visible: boolean) => {
    setOpen(visible);
    if (!visible) setId(crypto.randomUUID());
  };
  const move = useMutation({
    mutationFn: () =>
      apiPost<{ transfer: { repeated: boolean } }>("/admin/stock-transfers", {
        transfer_id: id,
        variant_id: row.variant_id,
        from_location_id: source!.id,
        to_location_id: to,
        quantity,
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: ({ transfer }) => {
      if (transfer.repeated) {
        toast.info(
          t({
            en: "This transfer had already gone through. Nothing was moved again.",
            bn: "এই স্থানান্তরটি আগেই হয়ে গেছে। আবার কোনো স্টক সরানো হয়নি।",
          }),
        );
      } else {
        toast.success(t({ en: "Stock transferred", bn: "স্টক স্থানান্তর হয়েছে" }));
      }
      show(false);
      setTo("");
      setText("");
      setNote("");
      return qc.invalidateQueries({ queryKey: ["stock-by-location"] });
    },
    onError: (e) => {
      toast.error(t(errorText(e)));
      // A refusal usually means the figures shown are out of date (sold or moved meanwhile).
      return qc.invalidateQueries({ queryKey: ["stock-by-location"] });
    },
  });

  if (!can("stock.edit") || !row.inventory_item_id || !source) return null;
  const label = {
    from: t({ en: "From", bn: "কোথা থেকে" }),
    to: t({ en: "To", bn: "কোথায়" }),
    quantity: t({ en: "Quantity", bn: "পরিমাণ" }),
    note: t({ en: "Note (optional)", bn: "নোট (ঐচ্ছিক)" }),
  };
  return (
    <Drawer open={open} onOpenChange={show}>
      <Drawer.Trigger asChild>
        <Button
          size="small"
          variant="transparent"
          aria-label={`${t({ en: "Transfer stock", bn: "স্টক স্থানান্তর" })}: ${name}`}
        >
          {t({ en: "Transfer", bn: "স্থানান্তর" })}
        </Button>
      </Drawer.Trigger>
      <Drawer.Content lang={lang}>
        <Drawer.Header>
          <Drawer.Title>{t({ en: "Stock transfer", bn: "স্টক স্থানান্তর" })}</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <div>
            <Text size="small" weight="plus">
              {row.product_title}
            </Text>
            <Text size="small" className="text-ui-fg-subtle">
              {[row.variant_title, row.sku].filter(Boolean).join(" · ")}
            </Text>
          </div>
          <div className="flex flex-col gap-y-1">
            <Label>{label.from}</Label>
            <Select
              value={source.id}
              onValueChange={(id) => {
                setFrom(id);
                if (id === to) setTo("");
              }}
            >
              <Select.Trigger aria-label={label.from}>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                {sources.map((l) => (
                  <Select.Item key={l.id} value={l.id}>
                    {l.name} ({free(l.id)})
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          <div className="flex flex-col gap-y-1">
            <Label>{label.to}</Label>
            <Select value={to} onValueChange={setTo}>
              <Select.Trigger aria-label={label.to}>
                <Select.Value placeholder={t({ en: "Pick a location", bn: "লোকেশন বেছে নিন" })} />
              </Select.Trigger>
              <Select.Content>
                {targets.map((l) => (
                  <Select.Item key={l.id} value={l.id}>
                    {l.name}
                    {notSold(l.id) && ` (${t(NOT_SOLD)})`}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={`transfer-quantity-${row.variant_id}`}>{label.quantity}</Label>
            <Input
              id={`transfer-quantity-${row.variant_id}`}
              inputMode="numeric"
              className="w-32"
              aria-invalid={text !== "" && quantity === null}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Text size="xsmall" className="text-ui-fg-subtle">
              {t({
                en: `Up to ${free(source.id)}: the units at this location that are not reserved for orders.`,
                bn: `সর্বোচ্চ ${free(source.id)}টি: এই লোকেশনের যে ইউনিটগুলো অর্ডারের জন্য সংরক্ষিত নয়।`,
              })}
            </Text>
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={`transfer-note-${row.variant_id}`}>{label.note}</Label>
            <Textarea
              id={`transfer-note-${row.variant_id}`}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          <Button
            disabled={!to || quantity === null}
            isLoading={move.isPending}
            onClick={() => move.mutate()}
          >
            {t({ en: "Transfer stock", bn: "স্টক স্থানান্তর করুন" })}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}
