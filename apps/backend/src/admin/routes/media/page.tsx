import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Photo } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Drawer,
  Input,
  Label,
  Select,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type DragEvent } from "react";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { useLang } from "../../lib/i18n";
import {
  fileToBase64,
  formatBytes,
  inKeptVersion,
  SOURCE_LABEL,
  uploadProblem,
  USAGE_LABEL,
  usageSummary,
  usageTitle,
  type MediaItem,
} from "../../lib/media";
import { useReachablePage } from "../../lib/paging";
import { usePermissions } from "../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../../lib/sdk";

// Media library (issue 808): every public photo in one place, so a picture is uploaded once and
// reused. Viewing needs `media.view`; uploading, editing and deleting need `media.edit` (the
// server checks both and writes the audit entries; this page only hides what a role cannot use).

const PAGE = 48;
const ALL = "__all";

type ListResponse = { items: MediaItem[]; count: number };
type Progress = { name: string; state: "waiting" | "sending" | "done" | "failed"; error?: string };

function Thumb({ item, className }: { item: MediaItem; className?: string }) {
  if (item.kind === "document") {
    return (
      <div className="text-ui-fg-subtle flex h-full w-full items-center justify-center text-sm font-semibold">
        PDF
      </div>
    );
  }
  return (
    <img
      src={item.url}
      alt={item.alt?.en ?? item.filename}
      loading="lazy"
      className={className ?? "h-full w-full object-contain"}
    />
  );
}

const MediaPage = () => {
  const { t, lang } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [mime, setMime] = useState(ALL);
  const [source, setSource] = useState(ALL);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const list = useQuery({
    queryKey: ["media", q, mime, source, offset],
    queryFn: () =>
      apiGet<ListResponse>("/admin/media", {
        q,
        mime: mime === ALL ? undefined : mime,
        source: source === ALL ? undefined : source,
        limit: PAGE,
        offset,
      }),
    enabled: can("media.view"),
  });
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, list.data?.count, PAGE, setOffset);
  const refresh = () => qc.invalidateQueries({ queryKey: ["media"] });

  async function sendFiles(files: File[]) {
    const rows: Progress[] = files.map((f) => ({ name: f.name, state: "waiting" }));
    const problems = files.map((f) => uploadProblem(f));
    problems.forEach((p, i) => {
      if (p) rows[i] = { name: files[i]!.name, state: "failed", error: t(p) };
    });
    setProgress([...rows]);
    // One request per file: a refused file does not hold up the others, and each body stays small.
    for (let i = 0; i < files.length; i++) {
      if (rows[i]!.state === "failed") continue;
      rows[i] = { ...rows[i]!, state: "sending" };
      setProgress([...rows]);
      try {
        await apiPost("/admin/media", {
          files: [{ filename: files[i]!.name, content: await fileToBase64(files[i]!) }],
        });
        rows[i] = { ...rows[i]!, state: "done" };
      } catch (e) {
        rows[i] = { ...rows[i]!, state: "failed", error: t(errorText(e)) };
      }
      setProgress([...rows]);
    }
    setOffset(0);
    refresh();
    const failed = rows.filter((r) => r.state === "failed").length;
    if (failed) {
      toast.error(
        t({
          en: `${failed} file(s) could not be added`,
          bn: `${failed}টি ফাইল যোগ করা যায়নি`,
        }),
      );
    } else {
      toast.success(t({ en: "Uploaded", bn: "আপলোড হয়েছে" }));
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (files.length) void sendFiles(files);
  }

  if (isLoading) return null;
  if (!can("media.view")) return <NoAccess />;
  const canEdit = can("media.edit");
  const items = list.data?.items ?? [];
  const count = list.data?.count ?? 0;
  const open = items.find((i) => i.id === openId) ?? null;
  const uploading = progress.some((p) => p.state === "waiting" || p.state === "sending");

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Media library", bn: "মিডিয়া লাইব্রেরি" }}
        help={{
          en: "Every photo used on the shop, in one place. Upload a picture once and reuse it on any product. A file that is still used somewhere cannot be deleted.",
          bn: "শপে ব্যবহৃত সব ছবি এক জায়গায়। একটি ছবি একবার আপলোড করে যেকোনো প্রোডাক্টে আবার ব্যবহার করুন। কোথাও ব্যবহৃত ফাইল মুছে ফেলা যায় না।",
        }}
      />
      {canEdit && (
        <div className="px-6 py-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex flex-col items-center gap-y-2 rounded-lg border border-dashed px-4 py-6 text-center ${
              dragging
                ? "border-ui-border-interactive bg-ui-bg-highlight"
                : "border-ui-border-strong"
            }`}
          >
            <Text size="small">
              {t({
                en: "Drop photos or PDF documents here, or choose files. Photos: JPEG, PNG, WebP or AVIF, up to 5 MB. Documents: PDF, up to 10 MB.",
                bn: "ছবি বা PDF ডকুমেন্ট এখানে ছেড়ে দিন, অথবা ফাইল বেছে নিন। ছবি: JPEG, PNG, WebP বা AVIF, সর্বোচ্চ 5 MB। ডকুমেন্ট: PDF, সর্বোচ্চ 10 MB।",
              })}
            </Text>
            <input
              ref={picker}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/avif,application/pdf"
              className="hidden"
              aria-label={t({ en: "Choose files", bn: "ফাইল বেছে নিন" })}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = "";
                if (files.length) void sendFiles(files);
              }}
            />
            <Button
              size="small"
              variant="secondary"
              disabled={uploading}
              onClick={() => picker.current?.click()}
            >
              {t({ en: "Choose files", bn: "ফাইল বেছে নিন" })}
            </Button>
          </div>
          {progress.length > 0 && (
            <ul className="mt-3 flex flex-col gap-y-1" aria-live="polite">
              {progress.map((p, i) => (
                <li key={`${p.name}-${i}`}>
                  <Text size="small" className={p.state === "failed" ? "text-ui-fg-error" : ""}>
                    {p.name}: {p.state === "waiting" && t({ en: "waiting", bn: "অপেক্ষায়" })}
                    {p.state === "sending" && t({ en: "uploading…", bn: "আপলোড হচ্ছে…" })}
                    {p.state === "done" && t({ en: "added", bn: "যোগ হয়েছে" })}
                    {p.state === "failed" && (p.error ?? "")}
                  </Text>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 px-6 py-3">
        <SearchInput
          size="small"
          className="w-64"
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
        <Select
          size="small"
          value={mime}
          onValueChange={(v) => {
            setMime(v);
            setOffset(0);
          }}
        >
          <Select.Trigger className="w-40" aria-label={t({ en: "Type", bn: "ধরন" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>{t({ en: "All types", bn: "সব ধরন" })}</Select.Item>
            {["image/jpeg", "image/png", "image/webp", "image/avif", "application/pdf"].map((m) => (
              <Select.Item key={m} value={m}>
                {m.replace("image/", "").replace("application/", "").toUpperCase()}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <Select
          size="small"
          value={source}
          onValueChange={(v) => {
            setSource(v);
            setOffset(0);
          }}
        >
          <Select.Trigger className="w-44" aria-label={t({ en: "From", bn: "উৎস" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>{t({ en: "Everything", bn: "সবকিছু" })}</Select.Item>
            {(Object.keys(SOURCE_LABEL) as (keyof typeof SOURCE_LABEL)[]).map((s) => (
              <Select.Item key={s} value={s}>
                {t(SOURCE_LABEL[s])}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <div
          className="ml-auto flex gap-x-1"
          role="group"
          aria-label={t({ en: "View", bn: "দেখার ধরন" })}
        >
          {(["grid", "list"] as const).map((v) => (
            <Button
              key={v}
              size="small"
              variant={view === v ? "secondary" : "transparent"}
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              {v === "grid" ? t({ en: "Grid", bn: "গ্রিড" }) : t({ en: "List", bn: "তালিকা" })}
            </Button>
          ))}
        </div>
      </div>
      {list.isError ? (
        <div className="px-6 py-4">
          <Text className="text-ui-fg-error">{t(errorText(list.error))}</Text>
        </div>
      ) : list.isLoading ? (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Loading…", bn: "লোড হচ্ছে…" })}
          </Text>
        </div>
      ) : !count ? (
        <div className="px-6 py-6">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "No files match.", bn: "কোনো ফাইল মেলেনি।" })}
          </Text>
        </div>
      ) : view === "grid" ? (
        <ul className="grid grid-cols-2 gap-4 px-6 py-4 md:grid-cols-4 lg:grid-cols-6">
          {items.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                onClick={() => setOpenId(i.id)}
                className="bg-ui-bg-base hover:bg-ui-bg-base-hover flex w-full flex-col gap-y-2 rounded-lg border p-2 text-left"
              >
                <div className="bg-ui-bg-subtle aspect-square w-full overflow-hidden rounded">
                  <Thumb item={i} />
                </div>
                <Text size="small" className="truncate" title={i.filename}>
                  {i.filename}
                </Text>
                <div className="flex flex-wrap items-center gap-1">
                  <Badge size="2xsmall">{t(SOURCE_LABEL[i.source])}</Badge>
                  {i.used_in.length > 0 && (
                    <Badge size="2xsmall" color="blue">
                      {t({
                        en: `Used in ${i.used_in.length}`,
                        bn: `${i.used_in.length}টিতে ব্যবহৃত`,
                      })}
                    </Badge>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="divide-y">
          {items.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                onClick={() => setOpenId(i.id)}
                className="hover:bg-ui-bg-base-hover flex w-full items-center gap-x-4 px-6 py-2 text-left"
              >
                <div className="bg-ui-bg-subtle h-12 w-12 shrink-0 overflow-hidden rounded">
                  <Thumb item={i} />
                </div>
                <div className="min-w-0 flex-1">
                  <Text size="small" className="truncate">
                    {i.filename}
                  </Text>
                  <Text size="xsmall" className="text-ui-fg-subtle truncate">
                    {usageSummary(
                      i.used_in.map((u) => ({ ...u, title: t(usageTitle(u)) })),
                      (n) => t({ en: `and ${n} more`, bn: `এবং আরও ${n}টি` }),
                    ) || t({ en: "Not used yet", bn: "এখনো ব্যবহার হয়নি" })}
                  </Text>
                </div>
                <Text size="small" className="text-ui-fg-subtle w-20 shrink-0">
                  {formatBytes(i.size_bytes)}
                </Text>
                <Badge size="2xsmall">{t(SOURCE_LABEL[i.source])}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between px-6 py-3">
        <Text size="small" className="text-ui-fg-subtle">
          {t({ en: `${count} files`, bn: `${count}টি ফাইল` })}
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
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        <Drawer.Content>
          {open && (
            <Details
              key={open.id}
              item={open}
              lang={lang}
              canEdit={canEdit}
              onChanged={refresh}
              onClose={() => setOpenId(null)}
            />
          )}
        </Drawer.Content>
      </Drawer>
    </Container>
  );
};

/** One file: preview, address to copy, alt text (English and Bangla), tags, where it is used. */
function Details({
  item,
  canEdit,
  onChanged,
  onClose,
}: {
  item: MediaItem;
  lang: string;
  canEdit: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { t } = useLang();
  const prompt = usePrompt();
  const [altEn, setAltEn] = useState(item.alt?.en ?? "");
  const [altBn, setAltBn] = useState(item.alt?.bn ?? "");
  const [tags, setTags] = useState((item.tags ?? []).join(", "));
  const used = item.used_in.length > 0;
  const isDoc = item.kind === "document";

  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/media/${item.id}`, {
        alt: { en: altEn, bn: altBn },
        tags: tags
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      onChanged();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/admin/media/${item.id}`),
    onSuccess: () => {
      toast.success(t({ en: "Deleted", bn: "মুছে ফেলা হয়েছে" }));
      onChanged();
      onClose();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(item.url);
      toast.success(t({ en: "Address copied", bn: "ঠিকানা কপি হয়েছে" }));
    } catch {
      toast.error(
        t({
          en: "Could not copy: select the address and copy it.",
          bn: "কপি করা যায়নি: ঠিকানা সিলেক্ট করে কপি করুন।",
        }),
      );
    }
  }

  async function confirmDelete() {
    const ok = await prompt({
      title: t({ en: `Delete ${item.filename}?`, bn: `${item.filename} মুছে ফেলবেন?` }),
      description: t({
        en: "The file is removed from the library and from storage. This cannot be undone.",
        bn: "ফাইলটি লাইব্রেরি ও স্টোরেজ থেকে মুছে যাবে। এটি ফেরানো যায় না।",
      }),
      confirmText: t({ en: "Delete", bn: "মুছে ফেলুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) remove.mutate();
  }

  return (
    <>
      <Drawer.Header>
        <Drawer.Title>{item.filename}</Drawer.Title>
        <Drawer.Description>
          {item.mime_type.replace("image/", "").replace("application/", "").toUpperCase()} ·{" "}
          {formatBytes(item.size_bytes)} · {t(SOURCE_LABEL[item.source])}
        </Drawer.Description>
      </Drawer.Header>
      <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
        {isDoc ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-ui-fg-interactive text-sm underline"
          >
            {t({ en: "Open the PDF (new tab)", bn: "PDF খুলুন (নতুন ট্যাব)" })}
          </a>
        ) : (
          <div className="bg-ui-bg-subtle flex max-h-72 justify-center overflow-hidden rounded">
            <img
              src={item.url}
              alt={item.alt?.en ?? item.filename}
              className="max-h-72 object-contain"
            />
          </div>
        )}
        <div className="flex flex-col gap-y-1">
          <Label size="small" htmlFor="media-url">
            {t({ en: "Address", bn: "ঠিকানা" })}
          </Label>
          <div className="flex gap-x-2">
            <Input id="media-url" size="small" readOnly value={item.url} />
            <Button size="small" variant="secondary" onClick={() => void copy()}>
              {t({ en: "Copy", bn: "কপি" })}
            </Button>
          </div>
        </div>
        {!isDoc && (
          <div className="flex flex-col gap-y-1">
            <Label size="small" htmlFor="media-alt-en">
              {t({ en: "Alt text (English)", bn: "অল্ট টেক্সট (ইংরেজি)" })}
            </Label>
            <Input
              id="media-alt-en"
              size="small"
              value={altEn}
              maxLength={200}
              disabled={!canEdit}
              onChange={(e) => setAltEn(e.target.value)}
            />
            <Label size="small" htmlFor="media-alt-bn">
              {t({ en: "Alt text (বাংলা)", bn: "অল্ট টেক্সট (বাংলা)" })}
            </Label>
            <Input
              id="media-alt-bn"
              size="small"
              lang="bn"
              value={altBn}
              maxLength={200}
              disabled={!canEdit}
              onChange={(e) => setAltBn(e.target.value)}
            />
            <Text size="xsmall" className="text-ui-fg-subtle">
              {t({
                en: "Describes the picture for people who cannot see it, and for Google.",
                bn: "যারা ছবি দেখতে পান না তাদের জন্য এবং Google-এর জন্য ছবির বর্ণনা।",
              })}
            </Text>
          </div>
        )}
        <div className="flex flex-col gap-y-1">
          <Label size="small" htmlFor="media-tags">
            {t({ en: "Tags (separate with commas)", bn: "ট্যাগ (কমা দিয়ে আলাদা করুন)" })}
          </Label>
          <Input
            id="media-tags"
            size="small"
            value={tags}
            disabled={!canEdit}
            onChange={(e) => setTags(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-y-1">
          <Text size="small" weight="plus">
            {t({ en: "Where it is used", bn: "কোথায় ব্যবহৃত" })}
          </Text>
          {used ? (
            <ul className="list-disc pl-5">
              {item.used_in.map((u) => (
                <li key={`${u.type}-${u.id}`}>
                  <Text size="small">
                    {t(usageTitle(u))}{" "}
                    <Text as="span" size="xsmall" className="text-ui-fg-subtle">
                      ({t(USAGE_LABEL[u.type])})
                    </Text>
                  </Text>
                </li>
              ))}
            </ul>
          ) : (
            <Text size="small" className="text-ui-fg-subtle">
              {t({ en: "Not used anywhere yet.", bn: "এখনো কোথাও ব্যবহার হয়নি।" })}
            </Text>
          )}
          {inKeptVersion(item.used_in) && (
            <Text size="xsmall" className="text-ui-fg-subtle">
              {t({
                en: "The shop keeps recent versions of the theme so that you can go back to one. You can delete this file when no kept version uses it any more.",
                bn: "আগের চেহারায় ফেরার জন্য দোকান থিমের সাম্প্রতিক সংস্করণগুলো রাখে। রাখা কোনো সংস্করণে আর ব্যবহার না হলে ফাইলটি মুছতে পারবেন।",
              })}
            </Text>
          )}
        </div>
      </Drawer.Body>
      <Drawer.Footer>
        {canEdit && (
          <>
            <Button
              size="small"
              variant="danger"
              disabled={used || remove.isPending}
              title={
                used
                  ? t({
                      en: "Remove it from where it is used first.",
                      bn: "আগে যেখানে ব্যবহৃত সেখান থেকে সরান।",
                    })
                  : undefined
              }
              onClick={() => void confirmDelete()}
            >
              {t({ en: "Delete", bn: "মুছে ফেলুন" })}
            </Button>
            <Button size="small" disabled={save.isPending} onClick={() => save.mutate()}>
              {t({ en: "Save", bn: "সেভ করুন" })}
            </Button>
          </>
        )}
        <Drawer.Close asChild>
          <Button size="small" variant="secondary">
            {t({ en: "Close", bn: "বন্ধ" })}
          </Button>
        </Drawer.Close>
      </Drawer.Footer>
    </>
  );
}

export const config = defineRouteConfig({ label: "Media library", icon: Photo });

export default MediaPage;
