import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Trash } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Drawer,
  IconButton,
  Input,
  Label,
  Select,
  Table,
  Text,
  toast,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { NoAccess, PageHeader } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { useLang, type Text as Copy } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

// Spec attributes (issue 1125): the shop's filter and spec vocabulary. Staff edit an attribute's
// English and Bangla label, its unit, for a number which way is better ("X vs Y" pages mark the
// winner of that spec row, issue 194), its spec table group on the product page (issue 1500: one of
// the existing groups or a new one; a group's label and rank are shared, so changing them changes
// every attribute in the group) and, for a list attribute, its options. The key and the type
// are fixed (product values, filters and the Package Builder rules read them). Viewing needs
// `catalogue.view`, saving `catalogue.edit`; the server refuses removing an option products still
// use and writes the audit entry.

type Option = { value: string; label: { en: string; bn?: string } };
type SpecGroup = { key: string; label: { en: string; bn?: string }; rank: number };
type Attribute = {
  id: string;
  key: string;
  type: "enum" | "enum_multi" | "number" | "boolean" | "text";
  label: { en: string; bn?: string };
  unit: string | null;
  better: "higher" | "lower" | null;
  options: Option[] | null;
  spec_group: SpecGroup | null;
};

const TYPES: Record<Attribute["type"], Copy> = {
  enum: { en: "One of a list", bn: "তালিকা থেকে একটি" },
  enum_multi: { en: "Several of a list", bn: "তালিকা থেকে একাধিক" },
  number: { en: "Number", bn: "সংখ্যা" },
  boolean: { en: "Yes / no", bn: "হ্যাঁ / না" },
  text: { en: "Text", bn: "লেখা" },
};

const isList = (a: Attribute) => a.type === "enum" || a.type === "enum_multi";

// The same rules as the server (issue 1500).
const GROUP_KEY = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const PLAIN = /^[^<>\p{Cc}]*$/u;
const NO_GROUP = "__none";
const NEW_GROUP = "__new";

/** Every group in use, one per key (the first attribute's label and rank), by rank. */
const groupsOf = (attributes: Attribute[]) =>
  [
    ...new Map(
      attributes
        .flatMap((a) => (a.spec_group ? [[a.spec_group.key, a.spec_group] as const] : []))
        .reverse(),
    ).values(),
  ].sort((x, y) => x.rank - y.rank);

function AttributeDrawer({
  attribute: a,
  groups,
  onClose,
}: {
  attribute: Attribute;
  groups: SpecGroup[];
  onClose: () => void;
}) {
  const { t } = useLang();
  const qc = useQueryClient();
  const [en, setEn] = useState(a.label.en);
  const [bn, setBn] = useState(a.label.bn ?? "");
  const [unit, setUnit] = useState(a.unit ?? "");
  const [better, setBetter] = useState<string>(a.better ?? "none");
  const [options, setOptions] = useState<Option[]>(a.options ?? []);
  const [pick, setPick] = useState(a.spec_group?.key ?? NO_GROUP);
  const [group, setGroup] = useState({
    key: a.spec_group?.key ?? "",
    en: a.spec_group?.label.en ?? "",
    bn: a.spec_group?.label.bn ?? "",
    rank: String(a.spec_group?.rank ?? ""),
  });
  const choose = (value: string) => {
    setPick(value);
    const g = groups.find((x) => x.key === value);
    setGroup(
      g
        ? { key: g.key, en: g.label.en, bn: g.label.bn ?? "", rank: String(g.rank) }
        : { key: "", en: "", bn: "", rank: "" },
    );
  };
  const saved = new Set((a.options ?? []).map((o) => o.value));
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/attributes/${a.id}`, {
        label: { en: en.trim(), ...(bn.trim() ? { bn: bn.trim() } : {}) },
        unit: unit.trim() || null,
        ...(a.type === "number" ? { better: better === "none" ? null : better } : {}),
        ...(isList(a)
          ? {
              options: options.map((o) => ({
                value: o.value.trim(),
                label: {
                  en: o.label.en.trim() || o.value.trim(),
                  ...(o.label.bn?.trim() ? { bn: o.label.bn.trim() } : {}),
                },
              })),
            }
          : {}),
        spec_group:
          pick === NO_GROUP
            ? null
            : {
                key: group.key.trim(),
                label: { en: group.en.trim(), ...(group.bn.trim() ? { bn: group.bn.trim() } : {}) },
                rank: Number(group.rank),
              },
      }),
    onSuccess: () => {
      toast.success(t({ en: "Attribute saved", bn: "অ্যাট্রিবিউট সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["attributes"] });
      onClose();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const setOption = (i: number, next: { value?: string; en?: string; bn?: string }) =>
    setOptions(
      options.map((o, j) =>
        j === i
          ? {
              value: next.value ?? o.value,
              label: { en: next.en ?? o.label.en, bn: next.bn ?? o.label.bn ?? "" },
            }
          : o,
      ),
    );
  const groupValid =
    pick === NO_GROUP ||
    (GROUP_KEY.test(group.key.trim()) &&
      group.key.trim().length <= 40 &&
      !!group.en.trim() &&
      PLAIN.test(group.en) &&
      PLAIN.test(group.bn) &&
      /^\d{1,3}$/.test(group.rank.trim()) &&
      (pick !== NEW_GROUP || !groups.some((g) => g.key === group.key.trim())));
  const valid =
    !!en.trim() && options.every((o) => o.value.trim() && !/[|,]/.test(o.value)) && groupValid;

  return (
    <Drawer open onOpenChange={(o) => !o && onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: `Edit ${a.label.en}`, bn: `${a.label.bn || a.label.en} এডিট করুন` })}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Key", bn: "কী" })}: <code>{a.key}</code> · {t(TYPES[a.type])}
          </Text>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="a-en">{t({ en: "Name (English)", bn: "নাম (ইংরেজি)" })}</Label>
            <Input id="a-en" value={en} maxLength={80} onChange={(e) => setEn(e.target.value)} />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="a-bn">{t({ en: "Name (Bangla)", bn: "নাম (বাংলা)" })}</Label>
            <Input
              id="a-bn"
              lang="bn"
              value={bn}
              maxLength={80}
              onChange={(e) => setBn(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="a-unit">
              {t({ en: "Unit (MP, W, TB …)", bn: "একক (MP, W, TB …)" })}
            </Label>
            <Input
              id="a-unit"
              value={unit}
              maxLength={20}
              onChange={(e) => setUnit(e.target.value)}
            />
          </div>
          {a.type === "number" && (
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="a-better">
                {t({
                  en: "On comparison pages, the better value is",
                  bn: "তুলনা পেজে ভালো মান হলো",
                })}
              </Label>
              <Select value={better} onValueChange={setBetter}>
                <Select.Trigger id="a-better">
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  <Select.Item value="higher">
                    {t({
                      en: "Higher (e.g. resolution, channels)",
                      bn: "বেশি (যেমন রেজোলিউশন, চ্যানেল)",
                    })}
                  </Select.Item>
                  <Select.Item value="lower">
                    {t({ en: "Lower (e.g. power use, weight)", bn: "কম (যেমন বিদ্যুৎ খরচ, ওজন)" })}
                  </Select.Item>
                  <Select.Item value="none">
                    {t({ en: "No winner for this spec", bn: "এই স্পেকে কোনো বিজয়ী নেই" })}
                  </Select.Item>
                </Select.Content>
              </Select>
            </div>
          )}
          <div className="flex flex-col gap-y-2">
            <Label htmlFor="a-group">
              {t({
                en: "Spec table group (product page)",
                bn: "স্পেসিফিকেশন টেবিলের গ্রুপ (পণ্যের পেজ)",
              })}
            </Label>
            <Select value={pick} onValueChange={choose}>
              <Select.Trigger id="a-group">
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value={NO_GROUP}>
                  {t({ en: "No group", bn: "কোনো গ্রুপ নেই" })}
                </Select.Item>
                {groups.map((g) => (
                  <Select.Item key={g.key} value={g.key}>
                    {t({ en: g.label.en, bn: g.label.bn || g.label.en })}
                  </Select.Item>
                ))}
                <Select.Item value={NEW_GROUP}>{t({ en: "New group", bn: "নতুন গ্রুপ" })}</Select.Item>
              </Select.Content>
            </Select>
            {pick !== NO_GROUP && (
              <>
                {pick === NEW_GROUP ? (
                  <div className="flex flex-col gap-y-1">
                    <Label htmlFor="a-group-key">
                      {t({
                        en: "Group key (a-z, 0-9, - or _; up to 40)",
                        bn: "গ্রুপ কী (a-z, 0-9, - বা _; সর্বোচ্চ 40)",
                      })}
                    </Label>
                    <Input
                      id="a-group-key"
                      value={group.key}
                      maxLength={40}
                      onChange={(e) => setGroup({ ...group, key: e.target.value })}
                    />
                  </div>
                ) : (
                  <Text size="xsmall" className="text-ui-fg-muted">
                    {t({
                      en: "A group has one name and position: changing them here changes every spec in this group.",
                      bn: "একটি গ্রুপের একটিই নাম ও অবস্থান: এখানে বদলালে এই গ্রুপের সব স্পেসিফিকেশনে বদলাবে।",
                    })}
                  </Text>
                )}
                <div className="grid grid-cols-[1fr_1fr_6rem] gap-2">
                  <div className="flex flex-col gap-y-1">
                    <Label htmlFor="a-group-en">
                      {t({ en: "Group name (English)", bn: "গ্রুপের নাম (ইংরেজি)" })}
                    </Label>
                    <Input
                      id="a-group-en"
                      value={group.en}
                      maxLength={60}
                      onChange={(e) => setGroup({ ...group, en: e.target.value })}
                    />
                  </div>
                  <div className="flex flex-col gap-y-1">
                    <Label htmlFor="a-group-bn">
                      {t({ en: "Group name (Bangla)", bn: "গ্রুপের নাম (বাংলা)" })}
                    </Label>
                    <Input
                      id="a-group-bn"
                      lang="bn"
                      value={group.bn}
                      maxLength={60}
                      onChange={(e) => setGroup({ ...group, bn: e.target.value })}
                    />
                  </div>
                  <div className="flex flex-col gap-y-1">
                    <Label htmlFor="a-group-rank">
                      {t({ en: "Position (0-999)", bn: "অবস্থান (0-999)" })}
                    </Label>
                    <Input
                      id="a-group-rank"
                      type="number"
                      min={0}
                      max={999}
                      step={1}
                      value={group.rank}
                      onChange={(e) => setGroup({ ...group, rank: e.target.value })}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
          {isList(a) && (
            <div className="flex flex-col gap-y-2">
              <Text weight="plus" size="small">
                {t({ en: "Options", bn: "অপশন" })}
              </Text>
              <Text size="xsmall" className="text-ui-fg-muted">
                {t({
                  en: "The value is what the spec CSV and the filters use; it cannot change once saved. An option that products use cannot be removed. Without Bangla, the Bangla site shows the English name.",
                  bn: "ভ্যালু হলো স্পেসিফিকেশন CSV ও ফিল্টারে যা ব্যবহার হয়; সেভ করার পর বদলানো যায় না। কোনো পণ্য যে অপশন ব্যবহার করে তা সরানো যায় না। বাংলা না থাকলে বাংলা সাইটে ইংরেজি নাম দেখায়।",
                })}
              </Text>
              {options.map((o, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2">
                  <Input
                    size="small"
                    value={o.value}
                    disabled={saved.has(o.value)}
                    placeholder={t({ en: "value", bn: "ভ্যালু" })}
                    aria-label={t({ en: `Option ${i + 1} value`, bn: `অপশন ${i + 1} ভ্যালু` })}
                    onChange={(e) => setOption(i, { value: e.target.value })}
                  />
                  <Input
                    size="small"
                    value={o.label.en}
                    placeholder="English"
                    aria-label={t({ en: `Option ${i + 1} English`, bn: `অপশন ${i + 1} ইংরেজি` })}
                    onChange={(e) => setOption(i, { en: e.target.value })}
                  />
                  <Input
                    size="small"
                    lang="bn"
                    value={o.label.bn ?? ""}
                    placeholder="বাংলা"
                    aria-label={t({ en: `Option ${i + 1} Bangla`, bn: `অপশন ${i + 1} বাংলা` })}
                    onChange={(e) => setOption(i, { bn: e.target.value })}
                  />
                  <IconButton
                    size="small"
                    variant="transparent"
                    aria-label={t({ en: `Remove option ${i + 1}`, bn: `অপশন ${i + 1} সরান` })}
                    onClick={() => setOptions(options.filter((_, j) => j !== i))}
                  >
                    <Trash />
                  </IconButton>
                </div>
              ))}
              <Button
                size="small"
                variant="secondary"
                className="self-start"
                onClick={() => setOptions([...options, { value: "", label: { en: "", bn: "" } }])}
              >
                {t({ en: "+ Add an option", bn: "+ অপশন যোগ করুন" })}
              </Button>
            </div>
          )}
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          <Button disabled={!valid} isLoading={save.isPending} onClick={() => save.mutate()}>
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

const AttributesPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const [editing, setEditing] = useState<Attribute | null>(null);
  const allowed = can("catalogue.view");
  const canEdit = can("catalogue.edit");
  const q = useQuery({
    queryKey: ["attributes"],
    queryFn: () => apiGet<{ attributes: Attribute[]; read_only: string[] }>("/admin/attributes"),
    enabled: allowed,
  });
  if (!isLoading && !allowed) return <NoAccess />;
  const rows = q.data?.attributes ?? [];
  const readOnly = q.data?.read_only ?? [];

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Spec attributes", bn: "স্পেসিফিকেশন অ্যাট্রিবিউট" }}
        help={{
          en: "The specs products can have and categories can filter by. Edit a name, unit or list of options here; add or remove a filter on a category's page.",
          bn: "পণ্যের যে স্পেসিফিকেশন থাকতে পারে এবং ক্যাটাগরি যেগুলো দিয়ে ফিল্টার করে। নাম, একক বা অপশনের তালিকা এখানে এডিট করুন; ক্যাটাগরির পেজে ফিল্টার যোগ বা সরান।",
        }}
      />
      <Text size="small" className="text-ui-fg-subtle px-6 py-3">
        {t({
          en: "“No Bangla”: the Bangla site shows the standard Bangla word for this name, or the English name if there is none. A catalogue import adds a Bangla name only where there never was one. It does not change a name you typed, or put back one you removed. If you changed the English name, the import adds no Bangla either: type it yourself.",
          bn: "“বাংলা নেই”: বাংলা সাইটে এই নামের প্রচলিত বাংলা শব্দটি দেখায়, না থাকলে ইংরেজি নাম। ক্যাটালগ ইমপোর্ট শুধু সেখানেই বাংলা নাম বসায় যেখানে আগে কখনো ছিল না। আপনার লেখা নাম বদলায় না, আর আপনি মুছে দিলে আবার বসায় না। ইংরেজি নাম বদলে থাকলেও ইমপোর্ট বাংলা নাম বসায় না: সেটি নিজে লিখুন।",
        })}
      </Text>
      <ScrollTable label={{ en: "Spec attributes", bn: "স্পেসিফিকেশন অ্যাট্রিবিউট" }}>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t({ en: "Name", bn: "নাম" })}</Table.HeaderCell>
            <Table.HeaderCell>{t({ en: "Key", bn: "কী" })}</Table.HeaderCell>
            <Table.HeaderCell>{t({ en: "Type", bn: "ধরন" })}</Table.HeaderCell>
            <Table.HeaderCell>{t({ en: "Unit", bn: "একক" })}</Table.HeaderCell>
            <Table.HeaderCell>{t({ en: "Spec group", bn: "স্পেসিফিকেশন গ্রুপ" })}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rows.map((a) => (
            <Table.Row key={a.id}>
              <Table.Cell>
                {canEdit && !readOnly.includes(a.id) ? (
                  <button
                    type="button"
                    className="text-left hover:underline"
                    onClick={() => setEditing(a)}
                  >
                    {a.label.en}
                  </button>
                ) : (
                  a.label.en
                )}
                {a.label.bn ? (
                  <span lang="bn" className="text-ui-fg-subtle">
                    {" "}
                    · {a.label.bn}
                  </span>
                ) : (
                  <Badge size="2xsmall" color="orange" className="ml-2">
                    {t({ en: "No Bangla", bn: "বাংলা নেই" })}
                  </Badge>
                )}
              </Table.Cell>
              <Table.Cell>
                <code>{a.key}</code>
              </Table.Cell>
              <Table.Cell>
                {t(TYPES[a.type])}
                {isList(a) && a.options?.length ? ` (${a.options.length})` : ""}
              </Table.Cell>
              <Table.Cell>{a.unit ?? "—"}</Table.Cell>
              <Table.Cell>
                {a.spec_group
                  ? t({
                      en: a.spec_group.label.en,
                      bn: a.spec_group.label.bn || a.spec_group.label.en,
                    })
                  : "—"}
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </ScrollTable>
      {editing && (
        <AttributeDrawer
          attribute={editing}
          groups={groupsOf(rows)}
          onClose={() => setEditing(null)}
        />
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Spec attributes", nested: "/products" });

export default AttributesPage;
