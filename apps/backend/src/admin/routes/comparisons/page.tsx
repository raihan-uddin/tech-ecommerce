import { defineRouteConfig } from "@medusajs/admin-sdk";
import { ArrowsPointingOut } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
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
import { useState, type FormEvent } from "react";
import { NoAccess, PageHeader } from "../../components/notices";
import { useLang } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../../lib/sdk";

// "X vs Y" comparison pages (issue 194): two products (by handle), a short verdict in English and
// বাংলা, the author's name and optional link, and a published switch. Viewing needs
// `catalogue.view`; writing needs `catalogue.edit`, or `catalogue.edit_content` with
// `content.publish` (the page is public once published). The server checks and audits.

type Comparison = {
  id: string;
  product_a: { handle: string; title: string } | null;
  product_b: { handle: string; title: string } | null;
  path: string | null;
  verdict: { en: string; bn: string };
  author_name: string;
  author_url: string | null;
  published: boolean;
  live: boolean;
};

const EMPTY = {
  product_a: "",
  product_b: "",
  en: "",
  bn: "",
  author_name: "",
  author_url: "",
  published: false,
};

const ComparisonsPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ["comparisons"],
    queryFn: () => apiGet<{ comparisons: Comparison[] }>("/admin/comparisons"),
    enabled: can("catalogue.view"),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["comparisons"] });
  const reset = () => {
    setForm(EMPTY);
    setEditing(null);
  };
  const fields = () => ({
    verdict: { en: form.en, bn: form.bn },
    author_name: form.author_name,
    author_url: form.author_url.trim() || null,
    published: form.published,
  });
  const save = useMutation({
    mutationFn: () =>
      editing
        ? apiPost(`/admin/comparisons/${editing}`, fields())
        : apiPost("/admin/comparisons", {
            product_a: form.product_a.trim(),
            product_b: form.product_b.trim(),
            ...fields(),
          }),
    onSuccess: () => {
      toast.success(t({ en: "Comparison saved", bn: "তুলনা সেভ হয়েছে" }));
      reset();
      refresh();
    },
    // The server says why: same product twice, a pair that exists, an unknown handle, the text.
    onError: (e) => toast.error(t(errorText(e))),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/admin/comparisons/${id}`),
    onSuccess: () => {
      toast.success(t({ en: "Comparison deleted", bn: "তুলনা মুছে ফেলা হয়েছে" }));
      refresh();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (isLoading) return null;
  if (!can("catalogue.view")) return <NoAccess />;
  const canEdit =
    can("catalogue.edit") || (can("catalogue.edit_content") && can("content.publish"));
  const set = (key: keyof typeof EMPTY) => (value: string | boolean) =>
    setForm((f) => ({ ...f, [key]: value }));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!save.isPending) save.mutate();
  }

  function edit(c: Comparison) {
    setEditing(c.id);
    setForm({
      product_a: c.product_a?.handle ?? "",
      product_b: c.product_b?.handle ?? "",
      en: c.verdict.en,
      bn: c.verdict.bn,
      author_name: c.author_name,
      author_url: c.author_url ?? "",
      published: c.published,
    });
  }

  async function confirmDelete(c: Comparison) {
    const name = `${c.product_a?.title ?? "?"} vs ${c.product_b?.title ?? "?"}`;
    const ok = await prompt({
      title: t({ en: `Delete “${name}”?`, bn: `“${name}” মুছে ফেলবেন?` }),
      description: t({
        en: "The page leaves the shop and the sitemap.",
        bn: "পেজটি শপ ও সাইটম্যাপ থেকে সরে যাবে।",
      }),
      confirmText: t({ en: "Delete", bn: "মুছে ফেলুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) remove.mutate(c.id);
  }

  const field = (id: string, label: { en: string; bn: string }, node: React.ReactNode) => (
    <div className="flex min-w-60 flex-1 flex-col gap-y-1">
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      {node}
    </div>
  );

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Comparisons", bn: "তুলনা পেজ" }}
        help={{
          en: "“X vs Y” pages at /compare/x-vs-y. A page shows once it is published and both products are on sale; it is indexed only when both product pages are.",
          bn: "/compare/x-vs-y ঠিকানায় “X বনাম Y” পেজ। প্রকাশ করলে এবং দুটি পণ্যই বিক্রিতে থাকলে পেজ দেখা যায়; দুটি পণ্যের পেজ ইনডেক্সযোগ্য হলে তবেই সার্চে আসে।",
        }}
      />
      {canEdit && (
        <form onSubmit={submit} className="flex flex-col gap-3 px-6 py-4">
          <div className="flex flex-wrap gap-3">
            {field(
              "cmp-a",
              { en: "First product (handle)", bn: "প্রথম পণ্য (হ্যান্ডেল)" },
              <Input
                id="cmp-a"
                size="small"
                placeholder="asus-tuf-f15"
                value={form.product_a}
                disabled={!!editing}
                onChange={(e) => set("product_a")(e.target.value)}
              />,
            )}
            {field(
              "cmp-b",
              { en: "Second product (handle)", bn: "দ্বিতীয় পণ্য (হ্যান্ডেল)" },
              <Input
                id="cmp-b"
                size="small"
                placeholder="lenovo-loq-15"
                value={form.product_b}
                disabled={!!editing}
                onChange={(e) => set("product_b")(e.target.value)}
              />,
            )}
          </div>
          {field(
            "cmp-en",
            { en: "Verdict (English)", bn: "সিদ্ধান্ত (ইংরেজি)" },
            <Textarea id="cmp-en" value={form.en} onChange={(e) => set("en")(e.target.value)} />,
          )}
          {field(
            "cmp-bn",
            { en: "Verdict (Bangla)", bn: "সিদ্ধান্ত (বাংলা)" },
            <Textarea id="cmp-bn" value={form.bn} onChange={(e) => set("bn")(e.target.value)} />,
          )}
          <div className="flex flex-wrap gap-3">
            {field(
              "cmp-author",
              { en: "Author", bn: "লেখক" },
              <Input
                id="cmp-author"
                size="small"
                value={form.author_name}
                onChange={(e) => set("author_name")(e.target.value)}
              />,
            )}
            {field(
              "cmp-author-url",
              { en: "Author link (optional, https)", bn: "লেখকের লিংক (ঐচ্ছিক, https)" },
              <Input
                id="cmp-author-url"
                size="small"
                placeholder="https://"
                value={form.author_url}
                onChange={(e) => set("author_url")(e.target.value)}
              />,
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-x-2">
              <Switch
                id="cmp-published"
                checked={form.published}
                onCheckedChange={(v) => set("published")(v)}
              />
              <Label htmlFor="cmp-published" size="small">
                {t({ en: "Published", bn: "প্রকাশিত" })}
              </Label>
            </div>
            <Button size="small" type="submit" disabled={save.isPending}>
              {editing
                ? t({ en: "Save changes", bn: "পরিবর্তন সেভ করুন" })
                : t({ en: "Add comparison", bn: "তুলনা যোগ করুন" })}
            </Button>
            {editing && (
              <Button size="small" variant="secondary" type="button" onClick={reset}>
                {t({ en: "Cancel", bn: "বাতিল" })}
              </Button>
            )}
          </div>
        </form>
      )}
      {list.isError ? (
        <div className="px-6 py-4">
          <Text className="text-ui-fg-error">{t(errorText(list.error))}</Text>
        </div>
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Products", bn: "পণ্য" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Address", bn: "ঠিকানা" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Status", bn: "অবস্থা" })}</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {list.data?.comparisons.map((c) => (
              <Table.Row key={c.id}>
                <Table.Cell>
                  {c.product_a?.title ?? "—"} vs {c.product_b?.title ?? "—"}
                </Table.Cell>
                <Table.Cell>{c.path ?? "—"}</Table.Cell>
                <Table.Cell>
                  <Badge size="2xsmall" color={c.live ? "green" : "grey"}>
                    {c.live
                      ? t({ en: "On the shop", bn: "শপে আছে" })
                      : c.published
                        ? t({ en: "Product not on sale", bn: "পণ্য বিক্রিতে নেই" })
                        : t({ en: "Draft", bn: "খসড়া" })}
                  </Badge>
                </Table.Cell>
                <Table.Cell className="text-right">
                  {canEdit && (
                    <>
                      <Button size="small" variant="transparent" onClick={() => edit(c)}>
                        {t({ en: "Edit", bn: "সম্পাদনা" })}
                      </Button>
                      <Button
                        size="small"
                        variant="transparent"
                        disabled={remove.isPending}
                        onClick={() => confirmDelete(c)}
                      >
                        {t({ en: "Delete", bn: "মুছে ফেলুন" })}
                      </Button>
                    </>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
            {list.data && !list.data.comparisons.length && (
              <Table.Row>
                <Table.Cell>
                  <Text size="small" className="text-ui-fg-subtle">
                    {t({ en: "No comparisons yet.", bn: "এখনো কোনো তুলনা নেই।" })}
                  </Text>
                </Table.Cell>
                <Table.Cell />
                <Table.Cell />
                <Table.Cell />
              </Table.Row>
            )}
          </Table.Body>
        </Table>
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Comparisons", icon: ArrowsPointingOut });

export default ComparisonsPage;
