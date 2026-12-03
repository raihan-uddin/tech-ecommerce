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
import { useState } from "react";
import { ApiPending, NoAccess, PageHeader } from "../../components/notices";
import { slugify } from "../../lib/catalogue";
import { usePermissions } from "../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorMessage, isApiMissing, sdk } from "../../lib/sdk";

type Brand = {
  id: string;
  name: string;
  handle: string;
  logo_url: string | null;
  website: string | null;
  is_active: boolean;
  rank: number;
  description: { en: string; bn: string } | null;
};
type Draft = Omit<Brand, "id">;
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
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(props.brand ?? empty);
  const [handleTouched, setHandleTouched] = useState(!!props.brand);
  const desc = d.description ?? { en: "", bn: "" };

  const upload = useMutation({
    mutationFn: (file: File) => sdk.admin.upload.create({ files: [file] }),
    onSuccess: ({ files }) => setD({ ...d, logo_url: files[0]?.url ?? null }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: () =>
      props.brand
        ? apiPost(`/admin/brands/${props.brand.id}`, { ...d })
        : apiPost("/admin/brands", { ...d }),
    onSuccess: () => {
      toast.success("Brand saved");
      qc.invalidateQueries({ queryKey: ["brands"] });
      props.onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Drawer open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>{props.brand ? `Edit ${props.brand.name}` : "New brand"}</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-name">Name · নাম</Label>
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
            <Label htmlFor="b-handle">Web address (handle)</Label>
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
            <Label htmlFor="b-logo">Logo</Label>
            {d.logo_url && <img src={d.logo_url} alt="" className="h-12 w-auto object-contain" />}
            <input
              id="b-logo"
              type="file"
              accept="image/png,image/svg+xml,image/webp,image/jpeg"
              onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-desc-en">Description (English)</Label>
            <Textarea
              id="b-desc-en"
              rows={3}
              value={desc.en}
              onChange={(e) => setD({ ...d, description: { ...desc, en: e.target.value } })}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-desc-bn">বিবরণ (বাংলা)</Label>
            <Textarea
              id="b-desc-bn"
              lang="bn"
              rows={3}
              value={desc.bn}
              onChange={(e) => setD({ ...d, description: { ...desc, bn: e.target.value } })}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-web">Website</Label>
            <Input
              id="b-web"
              type="url"
              value={d.website ?? ""}
              onChange={(e) => setD({ ...d, website: e.target.value || null })}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="b-rank">Sort order (lower shows first)</Label>
            <Input
              id="b-rank"
              type="number"
              value={d.rank}
              onChange={(e) => setD({ ...d, rank: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="b-active">Show on the website · ওয়েবসাইটে দেখান</Label>
            <Switch
              id="b-active"
              checked={d.is_active}
              onCheckedChange={(v) => setD({ ...d, is_active: v })}
            />
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">Cancel</Button>
          </Drawer.Close>
          <Button
            disabled={!d.name.trim() || !d.handle.trim() || upload.isPending}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

const BrandsPage = () => {
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<Brand | "new" | null>(null);
  const list = useQuery({
    queryKey: ["brands", q, offset],
    queryFn: () =>
      apiGet<{ brands: Brand[]; count: number }>("/admin/brands", { q, limit: PAGE, offset }),
    enabled: can("catalogue.view"),
    retry: (n, e) => !isApiMissing(e) && n < 2,
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/admin/brands/${id}`),
    onSuccess: () => {
      toast.success("Brand deleted");
      qc.invalidateQueries({ queryKey: ["brands"] });
    },
    // The server refuses while products still use the brand and says so.
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (isLoading) return null;
  if (!can("catalogue.view")) return <NoAccess />;
  const canEdit = can("catalogue.edit");
  const count = list.data?.count ?? 0;

  async function confirmDelete(b: Brand) {
    const ok = await prompt({
      title: `Delete ${b.name}?`,
      description: "Only brands with no products can be deleted. · পণ্য না থাকলে তবেই মুছবে।",
      confirmText: "Delete",
      cancelText: "Cancel",
    });
    if (ok) remove.mutate(b.id);
  }

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title="Brands"
        en="Brands shown on product pages and in the brand filter."
        bn="পণ্যের পাতায় ও ব্র্যান্ড ফিল্টারে যে ব্র্যান্ডগুলো দেখায়।"
        actions={
          canEdit && (
            <Button size="small" onClick={() => setEditing("new")}>
              New brand
            </Button>
          )
        }
      />
      <div className="px-6 py-3">
        <Input
          type="search"
          size="small"
          placeholder="Search brands"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
        />
      </div>
      {list.isError && isApiMissing(list.error) ? (
        <ApiPending api="GET /admin/brands" />
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Brand</Table.HeaderCell>
              <Table.HeaderCell>Handle</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
              <Table.HeaderCell>Order</Table.HeaderCell>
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
                <Table.Cell>
                  <Badge size="2xsmall" color={b.is_active ? "green" : "grey"}>
                    {b.is_active ? "Shown" : "Hidden"}
                  </Badge>
                </Table.Cell>
                <Table.Cell>{b.rank}</Table.Cell>
                <Table.Cell className="text-right">
                  {canEdit && (
                    <div className="flex justify-end gap-x-2">
                      <Button size="small" variant="secondary" onClick={() => setEditing(b)}>
                        Edit
                      </Button>
                      <Button size="small" variant="transparent" onClick={() => confirmDelete(b)}>
                        Delete
                      </Button>
                    </div>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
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
