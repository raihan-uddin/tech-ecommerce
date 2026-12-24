import { defineRouteConfig } from "@medusajs/admin-sdk";
import { ArrowsPointingOut } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Input,
  Label,
  Select,
  Switch,
  Table,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { publicStaffName } from "@technova/clients/staff-name";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { NoAccess, PageHeader } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { useLang } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../../lib/sdk";

// "X vs Y" comparison pages (issue 194): two products (by handle), a short verdict in English and
// বাংলা, the author's name and optional link, and a published switch. The page's written content
// (F-49): per product pros, cons (one per line), "Best for" and a badge, "Our verdict", and the
// author's role and description, each in English and বাংলা. A page without "Our verdict" in
// English stays out of search. Viewing needs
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
  content: Content | null;
  published: boolean;
  live: boolean;
};

type L10n = { en: string; bn: string };
type Side = {
  pros: { en: string[]; bn: string[] };
  cons: { en: string[]; bn: string[] };
  best_for: L10n;
  badge: "best_value" | "best_performance" | null;
};
type Content = { a: Side; b: Side; our_verdict: L10n; author_role: L10n; author_bio: L10n };

/** A list field: one line each, empty lines dropped. */
const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

const EMPTY_CONTENT_FIELDS = {
  a_pros_en: "",
  a_pros_bn: "",
  a_cons_en: "",
  a_cons_bn: "",
  a_best_en: "",
  a_best_bn: "",
  a_badge: "none",
  b_pros_en: "",
  b_pros_bn: "",
  b_cons_en: "",
  b_cons_bn: "",
  b_best_en: "",
  b_best_bn: "",
  b_badge: "none",
  verdict2_en: "",
  verdict2_bn: "",
  role_en: "",
  role_bn: "",
  bio_en: "",
  bio_bn: "",
};

const EMPTY = {
  product_a: "",
  product_b: "",
  en: "",
  bn: "",
  author_name: "",
  author_url: "",
  published: false,
  ...EMPTY_CONTENT_FIELDS,
};

type Form = typeof EMPTY;
type ContentKey = keyof typeof EMPTY_CONTENT_FIELDS;

/** The written content from the form. */
function contentOf(f: Form): Content {
  const side = (x: "a" | "b"): Side => ({
    pros: { en: lines(f[`${x}_pros_en`]), bn: lines(f[`${x}_pros_bn`]) },
    cons: { en: lines(f[`${x}_cons_en`]), bn: lines(f[`${x}_cons_bn`]) },
    best_for: { en: f[`${x}_best_en`], bn: f[`${x}_best_bn`] },
    badge: f[`${x}_badge`] === "none" ? null : (f[`${x}_badge`] as Side["badge"]),
  });
  return {
    a: side("a"),
    b: side("b"),
    our_verdict: { en: f.verdict2_en, bn: f.verdict2_bn },
    author_role: { en: f.role_en, bn: f.role_bn },
    author_bio: { en: f.bio_en, bn: f.bio_bn },
  };
}

/** The form fields for saved content (all empty when there is none). */
function formOf(c: Content | null): typeof EMPTY_CONTENT_FIELDS {
  if (!c) return EMPTY_CONTENT_FIELDS;
  const side = (x: "a" | "b", s: Side) => ({
    [`${x}_pros_en`]: s.pros.en.join("\n"),
    [`${x}_pros_bn`]: s.pros.bn.join("\n"),
    [`${x}_cons_en`]: s.cons.en.join("\n"),
    [`${x}_cons_bn`]: s.cons.bn.join("\n"),
    [`${x}_best_en`]: s.best_for.en,
    [`${x}_best_bn`]: s.best_for.bn,
    [`${x}_badge`]: s.badge ?? "none",
  });
  return {
    ...EMPTY_CONTENT_FIELDS,
    ...side("a", c.a),
    ...side("b", c.b),
    verdict2_en: c.our_verdict.en,
    verdict2_bn: c.our_verdict.bn,
    role_en: c.author_role.en,
    role_bn: c.author_role.bn,
    bio_en: c.author_bio.en,
    bio_bn: c.author_bio.bn,
  };
}

const ComparisonsPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ["comparisons"],
    queryFn: () => apiGet<{ comparisons: Comparison[]; shop_name?: L10n }>("/admin/comparisons"),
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
    content: contentOf(form),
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

  // What customers read as the author: the typed name, or the shop's for an email (issue 1736).
  const shopName = list.data?.shop_name;
  const authorShown = publicStaffName(form.author_name);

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
      ...formOf(c.content),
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
              <>
                <Input
                  id="cmp-author"
                  size="small"
                  value={form.author_name}
                  onChange={(e) => set("author_name")(e.target.value)}
                />
                {form.author_name.trim() ? (
                  <Text
                    size="xsmall"
                    className={authorShown ? "text-ui-fg-subtle" : "text-ui-fg-error"}
                    data-testid="public-author-name"
                  >
                    {authorShown
                      ? t({
                          en: `Customers will see: ${authorShown}`,
                          bn: `গ্রাহকরা দেখবেন: ${authorShown}`,
                        })
                      : t({
                          en: `An email address or user id cannot be shown. Customers see the shop's name instead${shopName ? `: ${shopName.en}` : ""}.`,
                          bn: `ইমেইল ঠিকানা বা ইউজার আইডি দেখানো যায় না। এর বদলে গ্রাহকরা দোকানের নাম দেখেন${shopName ? `: ${shopName.bn}` : ""}।`,
                        })}
                  </Text>
                ) : null}
              </>,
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
          <fieldset className="flex flex-col gap-3 rounded-md border border-ui-border-base p-3">
            <legend className="px-1">
              <Text size="small" weight="plus">
                {t({
                  en: "Written content (shown on the page)",
                  bn: "লেখা কনটেন্ট (পেজে দেখানো হয়)",
                })}
              </Text>
            </legend>
            {(["a", "b"] as const).map((x) => (
              <div key={x} className="flex flex-col gap-2">
                <Text size="small" weight="plus">
                  {x === "a"
                    ? t({ en: "First product", bn: "প্রথম পণ্য" })
                    : t({ en: "Second product", bn: "দ্বিতীয় পণ্য" })}
                </Text>
                <div className="flex flex-wrap gap-3">
                  {(["pros", "cons"] as const).flatMap((kind) =>
                    (["en", "bn"] as const).map((lang) => {
                      const key: ContentKey = `${x}_${kind}_${lang}`;
                      return field(
                        `cmp-${key}`,
                        {
                          en: `${kind === "pros" ? "Pros" : "Cons"} (${lang === "en" ? "English" : "Bangla"}, one per line)`,
                          bn: `${kind === "pros" ? "সুবিধা" : "অসুবিধা"} (${lang === "en" ? "ইংরেজি" : "বাংলা"}, প্রতি লাইনে একটি)`,
                        },
                        <Textarea
                          id={`cmp-${key}`}
                          value={form[key]}
                          onChange={(e) => set(key)(e.target.value)}
                        />,
                      );
                    }),
                  )}
                </div>
                <div className="flex flex-wrap gap-3">
                  {(["en", "bn"] as const).map((lang) => {
                    const key: ContentKey = `${x}_best_${lang}`;
                    return field(
                      `cmp-${key}`,
                      {
                        en: `Best for (${lang === "en" ? "English" : "Bangla"})`,
                        bn: `কাদের জন্য সেরা (${lang === "en" ? "ইংরেজি" : "বাংলা"})`,
                      },
                      <Input
                        id={`cmp-${key}`}
                        size="small"
                        value={form[key]}
                        onChange={(e) => set(key)(e.target.value)}
                      />,
                    );
                  })}
                  {field(
                    `cmp-${x}-badge`,
                    { en: "Badge", bn: "ব্যাজ" },
                    <Select value={form[`${x}_badge`]} onValueChange={(v) => set(`${x}_badge`)(v)}>
                      <Select.Trigger id={`cmp-${x}-badge`}>
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        <Select.Item value="none">
                          {t({ en: "No badge", bn: "ব্যাজ নেই" })}
                        </Select.Item>
                        <Select.Item value="best_value">
                          {t({ en: "Best value", bn: "সেরা মূল্য" })}
                        </Select.Item>
                        <Select.Item value="best_performance">
                          {t({ en: "Best performance", bn: "সেরা পারফরম্যান্স" })}
                        </Select.Item>
                      </Select.Content>
                    </Select>,
                  )}
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-3">
              {(["en", "bn"] as const).map((lang) =>
                field(
                  `cmp-verdict2-${lang}`,
                  {
                    en: `Our verdict (${lang === "en" ? "English" : "Bangla"})`,
                    bn: `আমাদের সিদ্ধান্ত (${lang === "en" ? "ইংরেজি" : "বাংলা"})`,
                  },
                  <Textarea
                    id={`cmp-verdict2-${lang}`}
                    value={form[`verdict2_${lang}`]}
                    onChange={(e) => set(`verdict2_${lang}`)(e.target.value)}
                  />,
                ),
              )}
            </div>
            <div className="flex flex-wrap gap-3">
              {(["role", "bio"] as const).flatMap((kind) =>
                (["en", "bn"] as const).map((lang) => {
                  const key: ContentKey = `${kind}_${lang}`;
                  return field(
                    `cmp-${key}`,
                    {
                      en: `${kind === "role" ? "Author role" : "Author description"} (${lang === "en" ? "English" : "Bangla"})`,
                      bn: `${kind === "role" ? "লেখকের পদবি" : "লেখকের পরিচিতি"} (${lang === "en" ? "ইংরেজি" : "বাংলা"})`,
                    },
                    <Input
                      id={`cmp-${key}`}
                      size="small"
                      value={form[key]}
                      onChange={(e) => set(key)(e.target.value)}
                    />,
                  );
                }),
              )}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-x-2">
              <Switch
                className="shrink-0"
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
        <ScrollTable label={{ en: "Comparisons", bn: "তুলনা পেজ" }}>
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
        </ScrollTable>
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Comparisons", icon: ArrowsPointingOut });

export default ComparisonsPage;
