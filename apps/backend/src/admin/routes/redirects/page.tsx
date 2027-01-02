import { defineRouteConfig } from "@medusajs/admin-sdk";
import { ArrowUturnLeft } from "@medusajs/icons";
import {
  Button,
  Container,
  Input,
  Label,
  Select,
  Table,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { shortDay } from "../../lib/dates";
import { useLang } from "../../lib/i18n";
import { oneClick } from "../../lib/one-click";
import { useReachablePage } from "../../lib/paging";
import { usePermissions } from "../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../../lib/sdk";

// Redirects (technical-seo-spec §2; issue 261): old path → new path, answered with a 301 by the
// storefront; or a path marked gone, answered with a 410 (issue 517). Viewing needs `content.view`; adding and deleting need `content.publish` (the
// server checks both and writes the audit entry).

type Redirect = { id: string; from_path: string; to_path: string | null; type: "301" | "410" };
const PAGE = 50;

type ImportReport = {
  dry_run: boolean;
  created: number;
  gone: number;
  updated: number;
  errors: { line: number; from: string; message: string }[];
};

/**
 * "Import from a CSV file" (issue 517): the old site's URL map as `from,to,type`. "Check" reports
 * every row without saving; "Import" saves the good rows. The server checks every row like the
 * form above and says which line it refused and why.
 */
function ImportCard({ onDone }: { onDone: () => void }) {
  const { t } = useLang();
  const [csv, setCsv] = useState("");
  const [report, setReport] = useState<ImportReport | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const run = useMutation({
    mutationFn: (dry_run: boolean) =>
      apiPost<ImportReport>("/admin/redirects/import", { csv, dry_run }),
    onSuccess: (r) => {
      setReport(r);
      if (!r.dry_run) {
        toast.success(
          t({
            en: `Imported ${r.created + r.gone + r.updated} redirects`,
            bn: `${r.created + r.gone + r.updated}টি রিডাইরেক্ট ইমপোর্ট হয়েছে`,
          }),
        );
        setCsv("");
        if (file.current) file.current.value = "";
        onDone();
      }
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setReport(null);
    if (f) setCsv(await f.text());
  }
  const ok = report ? report.created + report.gone + report.updated : 0;
  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <Text weight="plus" size="small">
        {t({ en: "Import from a CSV file", bn: "CSV ফাইল থেকে ইমপোর্ট" })}
      </Text>
      <Text size="small" className="text-ui-fg-subtle">
        {t({
          en: "One redirect per line: old path, new path, type. Leave the type out for 301; for a page that is gone write 410 and leave the new path empty. Example: /old-page,/new-page  or  /removed-page,,410. At most 2000 lines.",
          bn: "প্রতি লাইনে একটি রিডাইরেক্ট: পুরোনো পাথ, নতুন পাথ, ধরন। ধরন না দিলে 301; সরানো পেজের জন্য 410 লিখুন এবং নতুন পাথ ফাঁকা রাখুন। উদাহরণ: /old-page,/new-page  অথবা  /removed-page,,410। সর্বোচ্চ 2000 লাইন।",
        })}
      </Text>
      <input
        ref={file}
        type="file"
        accept=".csv,text/csv,text/plain"
        onChange={pick}
        aria-label={t({ en: "CSV file", bn: "CSV ফাইল" })}
        className="text-sm"
      />
      <textarea
        value={csv}
        onChange={(e) => {
          setCsv(e.target.value);
          setReport(null);
        }}
        rows={5}
        spellCheck={false}
        placeholder={"/old-page,/new-page\n/removed-page,,410"}
        aria-label={t({ en: "Or paste the lines here", bn: "অথবা লাইনগুলো এখানে পেস্ট করুন" })}
        className="bg-ui-bg-field border-ui-border-base rounded-md border p-2 font-mono text-sm"
      />
      <div className="flex gap-2">
        <Button
          size="small"
          variant="secondary"
          disabled={!csv.trim() || run.isPending}
          onClick={() => run.mutate(true)}
        >
          {t({ en: "Check the file", bn: "ফাইল যাচাই করুন" })}
        </Button>
        <Button
          size="small"
          disabled={!csv.trim() || run.isPending || !report || report.dry_run === false || ok === 0}
          onClick={() => run.mutate(false)}
        >
          {t({ en: "Import the good lines", bn: "সঠিক লাইনগুলো ইমপোর্ট করুন" })}
        </Button>
      </div>
      {report && (
        <div className="flex flex-col gap-y-1" role="status">
          <Text size="small">
            {report.dry_run
              ? t({
                  en: `Checked: ${report.created} moved, ${report.gone} gone, ${report.updated} existing updated, ${report.errors.length} lines refused. Nothing is saved yet.`,
                  bn: `যাচাই: ${report.created}টি সরানো, ${report.gone}টি চিরতরে সরানো, ${report.updated}টি বিদ্যমান আপডেট, ${report.errors.length}টি লাইন বাতিল। এখনো কিছু সেভ হয়নি।`,
                })
              : t({
                  en: `Saved: ${report.created} moved, ${report.gone} gone, ${report.updated} existing updated. ${report.errors.length} lines were refused.`,
                  bn: `সেভ হয়েছে: ${report.created}টি সরানো, ${report.gone}টি চিরতরে সরানো, ${report.updated}টি বিদ্যমান আপডেট। ${report.errors.length}টি লাইন বাতিল হয়েছে।`,
                })}
          </Text>
          {report.errors.slice(0, 50).map((e) => (
            <Text key={`${e.line}-${e.from}`} size="small" className="text-ui-fg-error">
              {t({ en: `Line ${e.line}`, bn: `লাইন ${e.line}` })}: {e.from || "—"}: {e.message}
            </Text>
          ))}
          {report.errors.length > 50 && (
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: `And ${report.errors.length - 50} more.`,
                bn: `আরও ${report.errors.length - 50}টি।`,
              })}
            </Text>
          )}
        </div>
      )}
    </div>
  );
}

const RedirectsPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [kind, setKind] = useState<"301" | "410">("301");
  const list = useQuery({
    queryKey: ["redirects", q, offset],
    queryFn: () =>
      apiGet<{ redirects: Redirect[]; count: number }>("/admin/redirects", {
        q,
        limit: PAGE,
        offset,
      }),
    enabled: can("content.view"),
  });
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, list.data?.count, PAGE, setOffset);
  const refresh = () => qc.invalidateQueries({ queryKey: ["redirects"] });
  const add = useMutation({
    mutationFn: () =>
      apiPost(
        "/admin/redirects",
        kind === "410" ? { from_path: from, type: "410" } : { from_path: from, to_path: to },
      ),
    onSuccess: () => {
      toast.success(t({ en: "Redirect saved", bn: "রিডাইরেক্ট সেভ হয়েছে" }));
      setFrom("");
      setTo("");
      refresh();
    },
    // The server says why: already listed, a loop, or a path it does not accept.
    onError: (e) => toast.error(t(errorText(e))),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/admin/redirects/${id}`),
    onSuccess: () => {
      toast.success(t({ en: "Redirect deleted", bn: "রিডাইরেক্ট মুছে ফেলা হয়েছে" }));
      refresh();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (isLoading) return null;
  if (!can("content.view")) return <NoAccess />;
  const canEdit = can("content.publish");
  const count = list.data?.count ?? 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (from.trim() && (kind === "410" || to.trim()) && !add.isPending) add.mutate();
  }

  async function confirmDelete(r: Redirect) {
    const ok = await prompt({
      title: t({
        en: `Delete the redirect from ${r.from_path}?`,
        bn: `${r.from_path} থেকে রিডাইরেক্ট মুছে ফেলবেন?`,
      }),
      description: t({
        en: "The old address will show “page not found” again.",
        bn: "পুরোনো ঠিকানায় আবার “পেজ পাওয়া যায়নি” দেখাবে।",
      }),
      confirmText: t({ en: "Delete", bn: "মুছে ফেলুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) remove.mutate(r.id);
  }

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Redirects", bn: "রিডাইরেক্ট" }}
        help={{
          en: "Send an old page address to its new one (301), or mark a removed page as gone for good (410). A change reaches the shop within a minute.",
          bn: "পুরোনো পেজের ঠিকানা নতুন ঠিকানায় পাঠান (301), অথবা সরিয়ে ফেলা পেজকে চিরতরে সরানো (410) হিসেবে চিহ্নিত করুন। পরিবর্তন এক মিনিটের মধ্যে শপে কার্যকর হয়।",
        }}
      />
      {canEdit && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3 px-6 py-4">
          <div className="flex min-w-60 flex-1 flex-col gap-y-1">
            <Label htmlFor="redirect-from" size="small">
              {t({ en: "Old path", bn: "পুরোনো পাথ" })}
            </Label>
            <Input
              id="redirect-from"
              size="small"
              placeholder="/old-page"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="flex w-56 flex-col gap-y-1">
            <Label htmlFor="redirect-kind" size="small">
              {t({ en: "What happens", bn: "কী হবে" })}
            </Label>
            <Select size="small" value={kind} onValueChange={(v) => setKind(v as "301" | "410")}>
              <Select.Trigger id="redirect-kind">
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value="301">
                  {t({ en: "Moved to a new page (301)", bn: "নতুন পেজে সরেছে (301)" })}
                </Select.Item>
                <Select.Item value="410">
                  {t({ en: "Gone for good (410)", bn: "চিরতরে সরানো হয়েছে (410)" })}
                </Select.Item>
              </Select.Content>
            </Select>
          </div>
          {kind === "301" && (
            <div className="flex min-w-60 flex-1 flex-col gap-y-1">
              <Label htmlFor="redirect-to" size="small">
                {t({ en: "New path", bn: "নতুন পাথ" })}
              </Label>
              <Input
                id="redirect-to"
                size="small"
                placeholder="/cctv-camera"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          )}
          <Button
            size="small"
            type="submit"
            disabled={!from.trim() || (kind === "301" && !to.trim()) || add.isPending}
          >
            {t({ en: "Add redirect", bn: "রিডাইরেক্ট যোগ করুন" })}
          </Button>
          <Text size="small" className="text-ui-fg-subtle w-full">
            {t({
              en: "Paths start with / and have no domain. The same rule covers the Bangla address (/bn/…).",
              bn: "পাথ / দিয়ে শুরু হয়, ডোমেইন ছাড়া। একই নিয়ম বাংলা ঠিকানাতেও (/bn/…) কাজ করে।",
            })}
          </Text>
        </form>
      )}
      {canEdit && <ImportCard onDone={refresh} />}
      <div className="px-6 py-3">
        <SearchInput
          size="small"
          placeholder={t({ en: "Search redirects", bn: "রিডাইরেক্ট খুঁজুন" })}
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
        <ScrollTable label={{ en: "Redirects", bn: "রিডাইরেক্ট" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Old path", bn: "পুরোনো পাথ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "New path", bn: "নতুন পাথ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Type", bn: "ধরন" })}</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {list.data?.redirects.map((r) => (
              <Table.Row key={r.id}>
                <Table.Cell>{r.from_path}</Table.Cell>
                <Table.Cell>
                  {r.type === "410" ? (
                    <Text size="small" className="text-ui-fg-subtle">
                      {t({ en: "No new page", bn: "নতুন পেজ নেই" })}
                    </Text>
                  ) : (
                    r.to_path
                  )}
                </Table.Cell>
                <Table.Cell>
                  {r.type === "410"
                    ? t({ en: "Gone (410)", bn: "সরানো (410)" })
                    : t({ en: "Moved (301)", bn: "সরেছে (301)" })}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {canEdit && (
                    <Button
                      size="small"
                      variant="transparent"
                      disabled={remove.isPending}
                      onClick={() => confirmDelete(r)}
                    >
                      {t({ en: "Delete", bn: "মুছে ফেলুন" })}
                    </Button>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
            {list.data && !list.data.count && (
              <Table.Row>
                <Table.Cell>
                  <Text size="small" className="text-ui-fg-subtle">
                    {t({ en: "No redirects yet.", bn: "এখনো কোনো রিডাইরেক্ট নেই।" })}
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
      <Table.Pagination
        count={count}
        pageSize={PAGE}
        pageIndex={Math.floor(offset / PAGE)}
        pageCount={Math.max(1, Math.ceil(count / PAGE))}
        canPreviousPage={offset > 0}
        canNextPage={offset + PAGE < count}
        previousPage={() => setOffset(Math.max(0, offset - PAGE))}
        nextPage={() => setOffset(offset + PAGE)}
      />
      <MissingPages canEdit={canEdit} />
    </Container>
  );
};

type MissingEntry = {
  path: string;
  hits: number;
  last_seen: string;
  referrer: string | null;
  suggestion: { path: string; kind: "category" | "product"; score: number } | null;
};

/**
 * "Pages visitors could not find" (issue 517): the 404 log of the last 90 days, most asked first,
 * with the closest category or product as a suggested target. One click makes the 301 (the same
 * route and checks as the form above), or marks the page gone (410), or hides the path.
 */
function MissingPages({ canEdit }: { canEdit: boolean }) {
  const { t, lang } = useLang();
  const qc = useQueryClient();
  const log = useQuery({
    queryKey: ["redirects-404"],
    queryFn: () =>
      apiGet<{ entries: MissingEntry[]; days: number }>("/admin/redirects/not-found", {
        limit: 50,
      }),
  });
  const done = () => {
    qc.invalidateQueries({ queryKey: ["redirects-404"] });
    qc.invalidateQueries({ queryKey: ["redirects"] });
  };
  const create = useMutation({
    mutationFn: (b: Record<string, unknown>) => apiPost("/admin/redirects", b),
    onSuccess: () => {
      toast.success(t({ en: "Redirect saved", bn: "রিডাইরেক্ট সেভ হয়েছে" }));
      done();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const hide = useMutation({
    mutationFn: (path: string) => apiPost("/admin/redirects/not-found", { path }),
    onSuccess: done,
    onError: (e) => toast.error(t(errorText(e))),
  });
  const entries = log.data?.entries ?? [];
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-y-1 px-6 py-4">
        <Text weight="plus" size="small">
          {t({ en: "Pages visitors could not find", bn: "যে পেজ ভিজিটররা খুঁজে পাননি" })}
        </Text>
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: `Addresses that showed “page not found” in the last ${log.data?.days ?? 90} days, most asked first. Only the address and the site that linked to it are kept, nothing about the visitor. A suggested page is the closest category or product by name: check it before you accept.`,
            bn: `গত ${log.data?.days ?? 90} দিনে যে ঠিকানাগুলোতে “পেজ পাওয়া যায়নি” দেখানো হয়েছে, বেশি চাওয়া আগে। শুধু ঠিকানা আর যে সাইট থেকে লিংক এসেছে সেটি রাখা হয়, ভিজিটর সম্পর্কে কিছু নয়। প্রস্তাবিত পেজ নামের দিক থেকে সবচেয়ে কাছের ক্যাটাগরি বা প্রোডাক্ট: গ্রহণের আগে দেখে নিন।`,
          })}
        </Text>
      </div>
      {log.isError ? (
        <div className="px-6 pb-4">
          <Text className="text-ui-fg-error">{t(errorText(log.error))}</Text>
        </div>
      ) : (
        <ScrollTable
          label={{ en: "Pages visitors could not find", bn: "যে পেজ ভিজিটররা খুঁজে পাননি" }}
        >
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Address", bn: "ঠিকানা" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Asked", bn: "কতবার" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Last", bn: "সর্বশেষ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Linked from", bn: "লিংক এসেছে" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Suggested page", bn: "প্রস্তাবিত পেজ" })}</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {entries.map((e) => (
              <Table.Row key={e.path}>
                <Table.Cell>{e.path}</Table.Cell>
                <Table.Cell>{e.hits}</Table.Cell>
                <Table.Cell>{shortDay(e.last_seen, lang)}</Table.Cell>
                <Table.Cell>{e.referrer ?? "—"}</Table.Cell>
                <Table.Cell>
                  {e.suggestion ? (
                    <span>
                      {e.suggestion.path}{" "}
                      <Text as="span" size="small" className="text-ui-fg-subtle">
                        (
                        {e.suggestion.kind === "category"
                          ? t({ en: "category", bn: "ক্যাটাগরি" })
                          : t({ en: "product", bn: "প্রোডাক্ট" })}
                        )
                      </Text>
                    </span>
                  ) : (
                    <Text size="small" className="text-ui-fg-subtle">
                      {t({ en: "none close enough", bn: "কাছাকাছি কিছু নেই" })}
                    </Text>
                  )}
                </Table.Cell>
                <Table.Cell className="text-right whitespace-nowrap">
                  {canEdit && (
                    <>
                      {e.suggestion && (
                        <Button
                          size="small"
                          variant="secondary"
                          disabled={create.isPending}
                          onClick={oneClick(() =>
                            create.mutate({ from_path: e.path, to_path: e.suggestion!.path }),
                          )}
                        >
                          {t({ en: "Create 301", bn: "301 তৈরি করুন" })}
                        </Button>
                      )}
                      <Button
                        size="small"
                        variant="transparent"
                        disabled={create.isPending}
                        onClick={oneClick(() => create.mutate({ from_path: e.path, type: "410" }))}
                      >
                        {t({ en: "Gone (410)", bn: "সরানো (410)" })}
                      </Button>
                      <Button
                        size="small"
                        variant="transparent"
                        disabled={hide.isPending}
                        onClick={oneClick(() => hide.mutate(e.path))}
                      >
                        {t({ en: "Hide", bn: "লুকান" })}
                      </Button>
                    </>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
            {log.data && !entries.length && (
              <Table.Row>
                <Table.Cell>
                  <Text size="small" className="text-ui-fg-subtle">
                    {t({
                      en: "No missing pages in the log.",
                      bn: "লগে কোনো হারানো পেজ নেই।",
                    })}
                  </Text>
                </Table.Cell>
                <Table.Cell />
                <Table.Cell />
                <Table.Cell />
                <Table.Cell />
                <Table.Cell />
              </Table.Row>
            )}
          </Table.Body>
        </ScrollTable>
      )}
    </div>
  );
}

export const config = defineRouteConfig({ label: "Redirects", icon: ArrowUturnLeft });

export default RedirectsPage;
