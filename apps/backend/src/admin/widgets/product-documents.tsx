import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, FocusModal, Input, Label, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PageHeader, SearchInput } from "../components/notices";
import { useLang } from "../lib/i18n";
import { formatBytes, type MediaItem, type ProductDocument } from "../lib/media";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

const MAX_DOCS = 10;

type Row = { media_id: string; filename: string; en: string; bn: string; size: number | null };

/**
 * "Documents (PDF)" on the product page (issue 808): datasheets, manuals, warranty cards. The
 * shop lists them under "Downloads" on the product page. Choose from the PDFs in the media
 * library (upload them there), give each a title in English and বাংলা, order them, and save: the
 * whole list is saved at once. Needs `media.edit` and a product edit right; the server checks both.
 */
const ProductDocuments = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can, canAny } = usePermissions();
  const qc = useQueryClient();
  const allowed = can("media.edit") && canAny("catalogue.edit", "catalogue.edit_content");
  const [rows, setRows] = useState<Row[]>([]);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  const current = useQuery({
    queryKey: ["product-documents", product.id],
    queryFn: () =>
      apiGet<{ documents: ProductDocument[] }>(`/admin/products/${product.id}/documents`),
    enabled: allowed,
  });
  useEffect(() => {
    if (!current.data || dirty) return;
    setRows(
      current.data.documents.map((d) => ({
        media_id: d.media_id,
        filename: d.title.en,
        en: d.title.en,
        bn: d.title.bn ?? "",
        size: d.size_bytes,
      })),
    );
  }, [current.data, dirty]);

  const library = useQuery({
    queryKey: ["media", "documents", q],
    queryFn: () =>
      apiGet<{ items: MediaItem[] }>("/admin/media", { kind: "document", q, limit: 48 }),
    enabled: open && allowed,
  });

  const save = useMutation({
    mutationFn: () =>
      apiPost("/admin/products/" + product.id + "/documents", {
        documents: rows.map((r) => ({
          media_id: r.media_id,
          title: { en: r.en.trim(), bn: r.bn.trim() },
        })),
      }),
    onSuccess: () => {
      toast.success(t({ en: "Documents saved", bn: "ডকুমেন্ট সেভ হয়েছে" }));
      setDirty(false);
      qc.invalidateQueries({ queryKey: ["product-documents", product.id] });
      qc.invalidateQueries({ queryKey: ["media"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (!allowed) return null;
  const change = (i: number, patch: Partial<Row>) => {
    setDirty(true);
    setRows((r) => r.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  };
  const move = (i: number, by: -1 | 1) => {
    setDirty(true);
    setRows((r) => {
      const next = [...r];
      const j = i + by;
      if (j < 0 || j >= next.length) return r;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  };
  const add = (m: MediaItem) => {
    if (rows.some((r) => r.media_id === m.id) || rows.length >= MAX_DOCS) return;
    setDirty(true);
    setRows((r) => [
      ...r,
      {
        media_id: m.id,
        filename: m.filename,
        en: m.filename.replace(/\.[^.]*$/, ""),
        bn: "",
        size: m.size_bytes,
      },
    ]);
    setOpen(false);
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Documents (PDF)", bn: "ডকুমেন্ট (PDF)" }}
        help={{
          en: "Datasheets, manuals and warranty cards. The product page lists them under “Downloads”. Upload the PDF in the Media library first, then add it here.",
          bn: "ডেটাশিট, ম্যানুয়াল ও ওয়ারেন্টি কার্ড। প্রোডাক্ট পেজে “ডাউনলোড”-এর নিচে দেখায়। আগে মিডিয়া লাইব্রেরিতে PDF আপলোড করুন, তারপর এখানে যোগ করুন।",
        }}
        actions={
          <Button
            size="small"
            variant="secondary"
            disabled={rows.length >= MAX_DOCS}
            onClick={() => setOpen(true)}
          >
            {t({ en: "Add a document", bn: "ডকুমেন্ট যোগ করুন" })}
          </Button>
        }
      />
      <div className="flex flex-col gap-y-4 px-6 py-4">
        {current.isError ? (
          <Text size="small" className="text-ui-fg-error">
            {t(errorText(current.error))}
          </Text>
        ) : !rows.length ? (
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "No documents on this product.", bn: "এই প্রোডাক্টে কোনো ডকুমেন্ট নেই।" })}
          </Text>
        ) : (
          rows.map((r, i) => (
            <div key={r.media_id} className="flex flex-col gap-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-x-2">
                <Text size="small" className="text-ui-fg-subtle truncate">
                  {r.filename} · {formatBytes(r.size)}
                </Text>
                <div className="flex shrink-0 gap-x-1">
                  <Button
                    size="small"
                    variant="transparent"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    aria-label={t({ en: "Move up", bn: "উপরে সরান" })}
                  >
                    ↑
                  </Button>
                  <Button
                    size="small"
                    variant="transparent"
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label={t({ en: "Move down", bn: "নিচে সরান" })}
                  >
                    ↓
                  </Button>
                  <Button
                    size="small"
                    variant="transparent"
                    onClick={() => {
                      setDirty(true);
                      setRows((x) => x.filter((_, n) => n !== i));
                    }}
                  >
                    {t({ en: "Remove", bn: "সরান" })}
                  </Button>
                </div>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <div className="flex flex-col gap-y-1">
                  <Label size="small" htmlFor={`doc-en-${i}`}>
                    {t({ en: "Title (English)", bn: "শিরোনাম (ইংরেজি)" })}
                  </Label>
                  <Input
                    id={`doc-en-${i}`}
                    size="small"
                    value={r.en}
                    maxLength={100}
                    onChange={(e) => change(i, { en: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-y-1">
                  <Label size="small" htmlFor={`doc-bn-${i}`}>
                    {t({ en: "Title (বাংলা)", bn: "শিরোনাম (বাংলা)" })}
                  </Label>
                  <Input
                    id={`doc-bn-${i}`}
                    size="small"
                    lang="bn"
                    value={r.bn}
                    maxLength={100}
                    onChange={(e) => change(i, { bn: e.target.value })}
                  />
                </div>
              </div>
            </div>
          ))
        )}
        <div className="flex justify-end">
          <Button size="small" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {t({ en: "Save documents", bn: "ডকুমেন্ট সেভ করুন" })}
          </Button>
        </div>
      </div>
      <FocusModal open={open} onOpenChange={setOpen}>
        <FocusModal.Content>
          <FocusModal.Header>
            <FocusModal.Title>{t({ en: "Add a document", bn: "ডকুমেন্ট যোগ করুন" })}</FocusModal.Title>
            <FocusModal.Description>
              {t({
                en: "PDFs in the media library. To add a new one, upload it in the Media library first.",
                bn: "মিডিয়া লাইব্রেরির PDF। নতুন যোগ করতে আগে মিডিয়া লাইব্রেরিতে আপলোড করুন।",
              })}
            </FocusModal.Description>
          </FocusModal.Header>
          <FocusModal.Body className="flex flex-col gap-y-3 overflow-y-auto p-6">
            <SearchInput
              size="small"
              className="max-w-sm"
              placeholder={t({ en: "Search documents", bn: "ডকুমেন্ট খুঁজুন" })}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {library.isError ? (
              <Text className="text-ui-fg-error">{t(errorText(library.error))}</Text>
            ) : !library.data?.items.length ? (
              <Text size="small" className="text-ui-fg-subtle">
                {library.isLoading
                  ? t({ en: "Loading…", bn: "লোড হচ্ছে…" })
                  : t({
                      en: "No PDF documents in the library.",
                      bn: "লাইব্রেরিতে কোনো PDF ডকুমেন্ট নেই।",
                    })}
              </Text>
            ) : (
              <ul className="flex flex-col divide-y rounded-lg border">
                {library.data.items.map((m) => {
                  const already = rows.some((r) => r.media_id === m.id);
                  return (
                    <li key={m.id} className="flex items-center justify-between gap-x-3 px-4 py-2">
                      <div className="min-w-0">
                        <Text size="small" className="truncate">
                          {m.filename}
                        </Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {formatBytes(m.size_bytes)}
                        </Text>
                      </div>
                      <Button
                        size="small"
                        variant="secondary"
                        disabled={already}
                        onClick={() => add(m)}
                      >
                        {already
                          ? t({ en: "Added", bn: "যোগ হয়েছে" })
                          : t({ en: "Add", bn: "যোগ করুন" })}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </FocusModal.Body>
        </FocusModal.Content>
      </FocusModal>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.after" });

export default ProductDocuments;
