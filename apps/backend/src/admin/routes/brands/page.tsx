import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Tag } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Drawer,
  Input,
  Label,
  Switch,
  Table,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BrandContentDrawer } from "../../components/brand-content";
import { SafetyNote } from "../../components/content-fields";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { slugify } from "../../lib/catalogue";
import { useLang } from "../../lib/i18n";
import { useReachablePage } from "../../lib/paging";
import { usePermissions } from "../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText, sdk } from "../../lib/sdk";

type Brand = {
  id: string;
  name: string;
  handle: string;
  logo_url: string | null;
  website: string | null;
  is_active: boolean;
  /** List only; missing from a server older than this screen. */
  product_count?: number;
  rank: number;
  description: { en: string; bn: string } | null;
  /** The brand page's own text (#164); saved through its own route, not the brand form. */
  content?: Record<string, unknown> | null;
};
type Draft = Omit<Brand, "id" | "content" | "product_count">;
const PAGE = 50;

const empty: Draft = {
  name: "",
  handle: "",
  logo_url: null,
  website: null,
  is_active: true,
  rank: 0,
  description: { en: "", bn: "" },
};

function BrandDrawer(props: { brand: Brand | null; open: boolean; onClose: () => void }) {
  const { t } = useLang();
  const qc = useQueryClient();
  // Only the brand form's own fields: the server refuses any other key (content has its own route).
  const [d, setD] = useState<Draft>(() => {
    const b = props.brand;
    if (!b) return empty;
    const { name, handle, logo_url, website, is_active, rank, description } = b;
    return { name, handle, logo_url, website, is_active, rank, description };
  });
  const [handleTouched, setHandleTouched] = useState(!!props.brand);
  const desc = d.description ?? { en: "", bn: "" };

  const upload = useMutation({
    mutationFn: (file: File) => sdk.admin.upload.create({ files: [file] }),
    onSuccess: ({ files }) => setD({ ...d, logo_url: files[0]?.url ?? null }),
    onError: (e) => toast.error(t(errorText(e))),
  });
  const save = useMutation({
    mutationFn: () =>
      props.brand
        ? apiPost(`/admin/brands/${props.brand.id}`, { ...d })
        : apiPost("/admin/brands", { ...d }),
    onSuccess: () => {
      toast.success(t({ en: "Brand saved", bn: "ব্র্যান্ড সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["brands"] });
      props.onClose();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <Drawer open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {props.brand
              ? t({ en: `Edit ${props.brand.name}`, bn: `${props.brand.name} এডিট করুন` })
              : t({ en: "New brand", bn: "নতুন ব্র্যান্ড" })}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-name">{t({ en: "Name", bn: "নাম" })}</Label>
            <Input
              id="b-name"
              value={d.name}
              onChange={(e) =>
                setD({
                  ...d,
                  name: e.target.value,
                  handle: handleTouched ? d.handle : slugify(e.target.value),
                })
              }
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-handle">
              {t({ en: "Web address (handle)", bn: "ওয়েব ঠিকানা (handle)" })}
            </Label>
            <Input
              id="b-handle"
              value={d.handle}
              onChange={(e) => {
                setHandleTouched(true);
                setD({ ...d, handle: e.target.value });
              }}
            />
            <Text size="xsmall" className="text-ui-fg-muted">
              /brand/{d.handle || "…"}
            </Text>
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-logo">{t({ en: "Logo", bn: "লোগো" })}</Label>
            {d.logo_url && <img src={d.logo_url} alt="" className="h-12 w-auto object-contain" />}
            <input
              id="b-logo"
              type="file"
              accept="image/png,image/webp,image/jpeg"
              onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-desc-en">
              {t({ en: "Description (English)", bn: "বিবরণ (ইংরেজি)" })}
            </Label>
            <Textarea
              id="b-desc-en"
              aria-describedby="b-desc-en-safety"
              rows={3}
              value={desc.en}
              onChange={(e) => setD({ ...d, description: { ...desc, en: e.target.value } })}
            />
            <SafetyNote id="b-desc-en-safety" text={desc.en} />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-desc-bn">
              {t({ en: "Description (Bangla)", bn: "বিবরণ (বাংলা)" })}
            </Label>
            <Textarea
              id="b-desc-bn"
              aria-describedby="b-desc-bn-safety"
              lang="bn"
              rows={3}
              value={desc.bn}
              onChange={(e) => setD({ ...d, description: { ...desc, bn: e.target.value } })}
            />
            <SafetyNote id="b-desc-bn-safety" text={desc.bn} />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-web">{t({ en: "Website", bn: "ওয়েবসাইট" })}</Label>
            <Input
              id="b-web"
              type="url"
              value={d.website ?? ""}
              onChange={(e) => setD({ ...d, website: e.target.value || null })}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-rank">
              {t({ en: "Sort order (lower shows first)", bn: "ক্রম (ছোট সংখ্যা আগে দেখায়)" })}
            </Label>
            <Input
              id="b-rank"
              type="number"
              value={d.rank}
              onChange={(e) => setD({ ...d, rank: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="b-active">
              {t({ en: "Show on the website", bn: "ওয়েবসাইটে দেখান" })}
            </Label>
            <Switch
              className="shrink-0"
              id="b-active"
              checked={d.is_active}
              onCheckedChange={(v) => setD({ ...d, is_active: v })}
            />
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          <Button
            disabled={!d.name.trim() || !d.handle.trim() || upload.isPending}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

const BrandsPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<Brand | "new" | null>(null);
  const [pageText, setPageText] = useState<Brand | null>(null);
  // SEO issues link here as /brands?text=<id> (issue 529). The list is paged, so the brand
  // is loaded on its own and the Page text drawer opens. Closing the drawer clears the query.
  const [searchParams, setSearchParams] = useSearchParams();
  const textId = searchParams.get("text");
  const linked = useQuery({
    queryKey: ["brand-text", textId],
    queryFn: () => apiGet<{ brand: Brand }>(`/admin/brands/${textId}`),
    enabled: Boolean(textId) && can("catalogue.view"),
  });
  useEffect(() => {
    const brand = linked.data?.brand;
    if (brand && textId && brand.id === textId) setPageText(brand);
  }, [linked.data, textId]);
  const list = useQuery({
    queryKey: ["brands", q, offset],
    queryFn: () =>
      apiGet<{ brands: Brand[]; count: number }>("/admin/brands", { q, limit: PAGE, offset }),
    enabled: can("catalogue.view"),
  });
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, list.data?.count, PAGE, setOffset);
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/admin/brands/${id}`),
    onSuccess: () => {
      toast.success(t({ en: "Brand deleted", bn: "ব্র্যান্ড মুছে ফেলা হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["brands"] });
    },
    // The server refuses while products still use the brand and says so.
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (isLoading) return null;
  if (!can("catalogue.view")) return <NoAccess />;
  const canEdit = can("catalogue.edit");
  // A brand page's text is live at once: the same right as a category page's text.
  const canEditText = canEdit || can("catalogue.edit_content", "content.publish");
  const count = list.data?.count ?? 0;

  async function confirmDelete(b: Brand) {
    const ok = await prompt({
      title: t({ en: `Delete ${b.name}?`, bn: `${b.name} মুছে ফেলবেন?` }),
      description: t({
        en: "Only brands with no products can be deleted.",
        bn: "যে ব্র্যান্ডে কোনো পণ্য নেই, শুধু সেটিই মুছে ফেলা যায়।",
      }),
      confirmText: t({ en: "Delete", bn: "মুছে ফেলুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) remove.mutate(b.id);
  }

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Brands", bn: "ব্র্যান্ড" }}
        help={{
          en: "Brands shown on product pages and in the brand filter.",
          bn: "পণ্যের পেজে ও ব্র্যান্ড ফিল্টারে যে ব্র্যান্ডগুলো দেখায়।",
        }}
        actions={
          canEdit && (
            <Button size="small" onClick={() => setEditing("new")}>
              {t({ en: "New brand", bn: "নতুন ব্র্যান্ড" })}
            </Button>
          )
        }
      />
      <div className="px-6 py-3">
        <SearchInput
          size="small"
          placeholder={t({ en: "Search brands", bn: "ব্র্যান্ড খুঁজুন" })}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
        />
      </div>
      {list.isError ? (
        <div className="px-6 py-4">
          <Text className="text-ui-fg-error">{t(errorText(list.error))}</Text>
        </div>
      ) : (
        <ScrollTable label={{ en: "Brands", bn: "ব্র্যান্ড" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Brand", bn: "ব্র্যান্ড" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Handle", bn: "হ্যান্ডেল" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Products", bn: "পণ্য" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Order", bn: "ক্রম" })}</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {list.data?.brands.map((b) => (
              <Table.Row key={b.id}>
                <Table.Cell>
                  <div className="flex items-center gap-x-2">
                    {b.logo_url && (
                      <img src={b.logo_url} alt="" className="h-6 w-10 object-contain" />
                    )}
                    {b.name}
                  </div>
                </Table.Cell>
                <Table.Cell>{b.handle}</Table.Cell>
                <Table.Cell>{b.product_count ?? "—"}</Table.Cell>
                <Table.Cell>
                  <Badge size="2xsmall" color={b.is_active ? "green" : "grey"}>
                    {b.is_active
                      ? t({ en: "Shown", bn: "দেখাচ্ছে" })
                      : t({ en: "Hidden", bn: "লুকানো" })}
                  </Badge>
                </Table.Cell>
                <Table.Cell>{b.rank}</Table.Cell>
                <Table.Cell className="text-right">
                  <div className="flex justify-end gap-x-2">
                    {canEditText && (
                      <Button size="small" variant="secondary" onClick={() => setPageText(b)}>
                        {t({ en: "Page text", bn: "পেজের লেখা" })}
                      </Button>
                    )}
                    {canEdit && (
                      <>
                        <Button size="small" variant="secondary" onClick={() => setEditing(b)}>
                          {t({ en: "Edit", bn: "এডিট করুন" })}
                        </Button>
                        <Button size="small" variant="transparent" onClick={() => confirmDelete(b)}>
                          {t({ en: "Delete", bn: "মুছে ফেলুন" })}
                        </Button>
                      </>
                    )}
                  </div>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </ScrollTable>
      )}
      {count > PAGE && (
        <Table.Pagination
          count={count}
          pageSize={PAGE}
          pageIndex={offset / PAGE}
          pageCount={Math.ceil(count / PAGE)}
          canPreviousPage={offset > 0}
          canNextPage={offset + PAGE < count}
          previousPage={() => setOffset(offset - PAGE)}
          nextPage={() => setOffset(offset + PAGE)}
        />
      )}
      {textId && linked.isError && (
        <div className="px-6 py-4">
          <Text className="text-ui-fg-error">{t(errorText(linked.error))}</Text>
        </div>
      )}
      {pageText && (
        <BrandContentDrawer
          brand={pageText}
          canEdit={canEditText}
          onClose={() => {
            setPageText(null);
            if (searchParams.get("text")) {
              const next = new URLSearchParams(searchParams);
              next.delete("text");
              setSearchParams(next, { replace: true });
            }
          }}
        />
      )}
      {editing && (
        <BrandDrawer
          brand={editing === "new" ? null : editing}
          open
          onClose={() => setEditing(null)}
        />
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Brands", icon: Tag, nested: "/products" });

export default BrandsPage;
