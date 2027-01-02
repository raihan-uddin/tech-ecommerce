import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Badge, Button, Container, FocusModal, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader, SearchInput } from "../components/notices";
import { useLang } from "../lib/i18n";
import { SOURCE_LABEL, type MediaItem } from "../lib/media";
import { useReachablePage } from "../lib/paging";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText, isMarginRefusal } from "../lib/sdk";

const PAGE = 36;

/**
 * "Pick from library" on the product page (issue 808): add photos that are already in the media
 * library instead of uploading the same file again. The chosen photos go after the product's own
 * and the ones it already shows are skipped. Needs `media.edit` and a product photo right (the
 * server checks both); Medusa's own Media screen still orders, removes and sets the thumbnail.
 */
const ProductMediaPicker = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can, canAny } = usePermissions();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const allowed = can("media.edit") && canAny("catalogue.edit", "catalogue.edit_content");

  const onProduct = new Set((product.images ?? []).map((i) => i.url));
  const list = useQuery({
    queryKey: ["media", "picker", q, offset],
    queryFn: () =>
      apiGet<{ items: MediaItem[]; count: number }>("/admin/media", {
        q,
        kind: "image",
        limit: PAGE,
        offset,
      }),
    enabled: open && allowed,
  });
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, list.data?.count, PAGE, setOffset);
  const attach = useMutation({
    // As Medusa's own saves of the product: its photo screens wait until it is read again (#2482).
    mutationKey: ["save-product", product.id],
    mutationFn: () =>
      apiPost<{ added: string[] }>("/admin/media/attach", {
        product_id: product.id,
        media_ids: picked,
      }),
    onSuccess: (r) => {
      toast.success(
        r.added.length
          ? t({
              en: `${r.added.length} photo(s) added to this product`,
              bn: `${r.added.length}টি ছবি এই প্রোডাক্টে যোগ হয়েছে`,
            })
          : t({
              en: "These photos were already on the product",
              bn: "ছবিগুলো আগে থেকেই প্রোডাক্টে ছিল",
            }),
      );
      setPicked([]);
      setOpen(false);
      // Medusa's product screen and ours both read the product again.
      qc.invalidateQueries({ queryKey: ["media"] });
      return qc.invalidateQueries({ queryKey: ["products"] });
    },
    // The photos are busy: the Price box on this page says it (lib/margin-refusal.ts).
    onError: (e) => {
      if (!isMarginRefusal(e)) toast.error(t(errorText(e)));
    },
  });

  if (!allowed) return null;
  const items = list.data?.items ?? [];
  const count = list.data?.count ?? 0;
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Photos from the library", bn: "লাইব্রেরি থেকে ছবি" }}
        help={{
          en: "Add photos that are already in the media library, instead of uploading them again.",
          bn: "আবার আপলোড না করে মিডিয়া লাইব্রেরিতে থাকা ছবি যোগ করুন।",
        }}
        actions={
          <Button size="small" variant="secondary" onClick={() => setOpen(true)}>
            {t({ en: "Pick from library", bn: "লাইব্রেরি থেকে বেছে নিন" })}
          </Button>
        }
      />
      <FocusModal open={open} onOpenChange={setOpen}>
        <FocusModal.Content>
          <FocusModal.Header>
            <FocusModal.Title>
              {t({ en: "Pick from library", bn: "লাইব্রেরি থেকে বেছে নিন" })}
            </FocusModal.Title>
            <FocusModal.Description>
              {t({
                en: `Choose photos for “${product.title}”. Photos it already has are marked.`,
                bn: `“${product.title}”-এর জন্য ছবি বেছে নিন। যে ছবি আগে থেকেই আছে সেগুলো চিহ্নিত।`,
              })}
            </FocusModal.Description>
          </FocusModal.Header>
          <FocusModal.Body className="flex flex-col gap-y-4 overflow-y-auto p-6">
            <SearchInput
              size="small"
              className="max-w-sm"
              placeholder={t({
                en: "Search name, tag, alt text or product",
                bn: "নাম, ট্যাগ, অল্ট টেক্সট বা প্রোডাক্ট খুঁজুন",
              })}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setOffset(0);
              }}
            />
            {list.isError ? (
              <Text className="text-ui-fg-error">{t(errorText(list.error))}</Text>
            ) : !count ? (
              <Text size="small" className="text-ui-fg-subtle">
                {list.isLoading
                  ? t({ en: "Loading…", bn: "লোড হচ্ছে…" })
                  : t({ en: "No photos match.", bn: "কোনো ছবি মেলেনি।" })}
              </Text>
            ) : (
              <ul className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-6">
                {items.map((i) => {
                  const already = onProduct.has(i.url);
                  const chosen = picked.includes(i.id);
                  return (
                    <li key={i.id}>
                      <button
                        type="button"
                        disabled={already}
                        aria-pressed={chosen}
                        onClick={() => toggle(i.id)}
                        className={`bg-ui-bg-base flex w-full flex-col gap-y-2 rounded-lg border p-2 text-left disabled:opacity-50 ${
                          chosen
                            ? "border-ui-border-interactive ring-ui-border-interactive ring-2"
                            : ""
                        }`}
                      >
                        <div className="bg-ui-bg-subtle aspect-square w-full overflow-hidden rounded">
                          <img
                            src={i.url}
                            alt={i.alt?.en ?? i.filename}
                            loading="lazy"
                            className="h-full w-full object-contain"
                          />
                        </div>
                        <Text size="small" className="truncate" title={i.filename}>
                          {i.filename}
                        </Text>
                        <div className="flex flex-wrap gap-1">
                          <Badge size="2xsmall">{t(SOURCE_LABEL[i.source])}</Badge>
                          {already && (
                            <Badge size="2xsmall" color="green">
                              {t({ en: "On this product", bn: "এই প্রোডাক্টে আছে" })}
                            </Badge>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex items-center justify-between">
              <Text size="small" className="text-ui-fg-subtle">
                {t({ en: `${count} photos`, bn: `${count}টি ছবি` })}
              </Text>
              <div className="flex gap-x-2">
                <Button
                  size="small"
                  variant="secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE))}
                >
                  {t({ en: "Previous", bn: "আগের" })}
                </Button>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={offset + PAGE >= count}
                  onClick={() => setOffset(offset + PAGE)}
                >
                  {t({ en: "Next", bn: "পরের" })}
                </Button>
              </div>
            </div>
          </FocusModal.Body>
          <FocusModal.Footer>
            <Text size="small" className="text-ui-fg-subtle mr-auto">
              {t({ en: `${picked.length} selected`, bn: `${picked.length}টি বাছা হয়েছে` })}
            </Text>
            <Button size="small" variant="secondary" onClick={() => setOpen(false)}>
              {t({ en: "Cancel", bn: "বাতিল" })}
            </Button>
            <Button
              size="small"
              disabled={!picked.length || attach.isPending}
              onClick={() => attach.mutate()}
            >
              {t({ en: "Add to this product", bn: "এই প্রোডাক্টে যোগ করুন" })}
            </Button>
          </FocusModal.Footer>
        </FocusModal.Content>
      </FocusModal>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.after" });

export default ProductMediaPicker;
