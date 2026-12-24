import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Badge, Button, Container, Table, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Help, NoAccess, PageHeader } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { useLang } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText, isConflict } from "../../lib/sdk";
import {
  APPLY_FAILED,
  COUNT_WARNING,
  countAgain,
  countCsv,
  difference,
  isCsvFile,
  movedSince,
  problemText,
  raisesStock,
  recountAfter,
  remaining,
  SHOWN_ROWS,
  websiteText,
  type CountChange,
  type CountIssue,
  type CountPreview,
  type CountResult,
  type NotApplied,
} from "../../lib/stock-count";
import { NOT_SOLD } from "../../lib/stock-by-location";

/** Rows an apply left out or refused, with the stock of their first preview (`from`). */
type Rest = { name: string; changes: CountChange[] };
type Sheet = { name: string; csv: string; preview: CountPreview };

function downloadCsv(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Stock count (#318): upload a count sheet (CSV), see what it would change, then apply. The
 * server works out the diff and applies it; only roles with `stock.edit` get here.
 */
const StockCountPage = () => {
  const { t } = useLang();
  const prompt = usePrompt();
  const { can, isLoading } = usePermissions();
  const input = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<Sheet>();
  // Rejected rows of the uploaded file. Kept apart from the sheet: a sheet made of the rows that
  // are left does not have them, and staff must still see that they were not used.
  const [issues, setIssues] = useState<CountIssue[]>([]);
  const [done, setDone] = useState<CountResult & { rest?: Rest }>();
  // Rows whose counted number cannot be used again; kept until a later count applies them or finds
  // them correct, or staff dismiss the list.
  const [recount, setRecount] = useState<NotApplied[]>([]);

  const template = useMutation({
    mutationFn: () => apiGet<{ csv: string }>("/admin/stock-count/template"),
    onSuccess: ({ csv }) => downloadCsv("stock-count.csv", csv),
    onError: (e) => toast.error(t(errorText(e))),
  });
  const preview = useMutation({
    mutationFn: async (file: File) => {
      if (!isCsvFile(file.name)) {
        throw new Error(
          t({
            en: "Choose a .csv file. In Excel: File → Save As → CSV.",
            bn: "একটি .csv ফাইল বেছে নিন। Excel-এ: File → Save As → CSV।",
          }),
        );
      }
      const csv = await file.text();
      const res = await apiPost<CountPreview>("/admin/stock-count/preview", { csv });
      return { name: file.name, csv, preview: res };
    },
    onSuccess: (s) => {
      apply.reset();
      setRecount((before) => recountAfter(before, s.preview.correct, []));
      setIssues(s.preview.issues);
      setDone(undefined);
      setSheet(s);
    },
    onError: (e) => {
      setSheet(undefined);
      toast.error(t(errorText(e)));
    },
  });
  // Rows an apply left out or refused (issue 1726), as a sheet of their own. A row whose stock moved
  // since its first preview must be counted again; the others are previewed without it.
  const previewRest = useMutation({
    mutationFn: async ({ name, changes }: Rest) => {
      const moved: NotApplied[] = [];
      let left = changes;
      while (left.length) {
        const csv = countCsv(left);
        const res = await apiPost<CountPreview>("/admin/stock-count/preview", { csv });
        const gone = movedSince(left, res);
        if (!gone.length) return { moved, sheet: { name, csv, preview: res } };
        moved.push(...gone);
        const lines = new Set(gone.map((r) => r.line));
        left = left.filter((c) => !lines.has(c.line));
      }
      return { moved, sheet: undefined };
    },
    onSuccess: ({ moved, sheet }) => {
      setDone(undefined);
      setSheet(sheet);
      if (!moved.length) return;
      setRecount((before) => recountAfter(before, [], moved));
      const changed = moved.some((r) => r.problem === "stock_changed");
      toast.warning(t(problemText(changed ? "stock_changed" : "maybe_applied")));
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const apply = useMutation({
    mutationFn: (s: Sheet) =>
      apiPost<CountResult>("/admin/stock-count/apply", { csv: s.csv, token: s.preview.token }),
    onSuccess: (r, s) => {
      setSheet(undefined);
      setRecount((before) => recountAfter(before, s.preview.changes, r.not_applied));
      if (r.not_applied.length) {
        const not_applied = r.not_applied.filter((row) => !countAgain(row));
        const changes = remaining(s.preview.changes, not_applied);
        setDone({ ...r, not_applied, ...(changes.length && { rest: { name: s.name, changes } }) });
        toast.warning(t({ en: "Some rows were not updated", bn: "কিছু সারি আপডেট হয়নি" }));
        return;
      }
      setDone(r);
      toast.success(t({ en: "Stock updated", bn: "স্টক আপডেট হয়েছে" }));
    },
    // 409: nothing was written, most often because stock moved since the preview. The same check
    // then lists the products to count again and previews the others.
    onError: (e, s) => {
      toast.error(t(errorText(e)));
      if (isConflict(e)) previewRest.mutate({ name: s.name, changes: s.preview.changes });
    },
  });

  if (isLoading) return null;
  if (!can("stock.edit")) return <NoAccess />;

  const p = sheet?.preview;
  // One at a time: a slow answer about the old rows must not replace a newer sheet.
  const busy = preview.isPending || previewRest.isPending || apply.isPending;
  const raised = p?.changes.filter(raisesStock).length ?? 0;
  const confirmApply = async () => {
    if (!sheet || !p) return;
    const ok = await prompt({
      title: t({ en: "Update stock now?", bn: "এখনই স্টক আপডেট করবেন?" }),
      description: t({
        en: `${p.changes.length} stock quantities will change; ${raised} of them go up. ${COUNT_WARNING.en} ${websiteText(p).en}`,
        bn: `${p.changes.length}টি পণ্যের স্টকের পরিমাণ বদলাবে; এর মধ্যে ${raised}টির স্টক বাড়বে। ${COUNT_WARNING.bn} ${websiteText(p).bn}`,
      }),
      confirmText: t({ en: "Update stock", bn: "স্টক আপডেট করুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      variant: "confirmation",
    });
    if (ok) apply.mutate(sheet);
  };

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Stock count", bn: "স্টক গণনা" }}
          help={{
            en: "Set the stock of many products at once from a count sheet. Products that are not in the file keep their stock.",
            bn: "গণনার শিট থেকে একসাথে অনেক পণ্যের স্টক ঠিক করুন। ফাইলে না থাকা পণ্যের স্টক আগের মতোই থাকবে।",
          }}
        />
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <Help
            en="1. Download the sheet. 2. Write the counted quantity for each product (leave it empty if you did not count it). 3. Save as CSV and upload it here. You see every change before anything is saved."
            bn="1. শিট ডাউনলোড করুন। 2. প্রতিটি পণ্যের গোনা পরিমাণ লিখুন (না গুনলে ফাঁকা রাখুন)। 3. CSV হিসেবে সেভ করে এখানে আপলোড করুন। সেভ হওয়ার আগে প্রতিটি পরিবর্তন দেখে নিতে পারবেন।"
          />
          <Help
            en="Always count again before you upload: an old file can look right by chance."
            bn="আপলোডের আগে সব সময় আবার গুনুন: পুরোনো ফাইল কাকতালীয়ভাবে ঠিক মনে হতে পারে।"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              variant="secondary"
              isLoading={template.isPending}
              onClick={() => template.mutate()}
            >
              {t({ en: "Download count sheet", bn: "গণনার শিট ডাউনলোড করুন" })}
            </Button>
            <Button
              size="small"
              isLoading={preview.isPending}
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {t({ en: "Upload filled sheet (CSV)", bn: "পূরণ করা শিট আপলোড করুন (CSV)" })}
            </Button>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              disabled={busy}
              aria-label={t({ en: "Count sheet file (CSV)", bn: "গণনার শিট ফাইল (CSV)" })}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ""; // the same file can be chosen again after a fix
                if (file) preview.mutate(file);
              }}
            />
          </div>
        </div>
      </Container>

      {apply.isError && (
        <Container className="px-6 py-4" role="alert">
          <Text weight="plus">{t(APPLY_FAILED)}</Text>
        </Container>
      )}

      {done && (
        <Container className="flex flex-col gap-y-2 px-6 py-4" role="status">
          <Text weight="plus">
            {done.updated || done.batch_id
              ? t({
                  en: `Stock updated for ${done.updated} products.`,
                  bn: `${done.updated}টি পণ্যের স্টক আপডেট হয়েছে।`,
                })
              : t({
                  en: "Nothing to change: the stock already matches the file.",
                  bn: "কিছু বদলানোর নেই: স্টক আগে থেকেই ফাইলের সাথে মিলে আছে।",
                })}
          </Text>
          {done.batch_id && (
            <Help
              en={`Every change is in the Activity log under batch ${done.batch_id}.`}
              bn={`প্রতিটি পরিবর্তন অ্যাক্টিভিটি লগে ব্যাচ ${done.batch_id} নামে আছে।`}
            />
          )}
          {done.rest && (
            <>
              <Text weight="plus">
                {t({
                  en: `${done.not_applied.length} rows were not updated:`,
                  bn: `${done.not_applied.length}টি সারি আপডেট হয়নি:`,
                })}
              </Text>
              <ScrollTable
                label={{ en: "Rows that were not updated", bn: "যে সারিগুলো আপডেট হয়নি" }}
              >
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>{t({ en: "Line", bn: "লাইন" })}</Table.HeaderCell>
                    <Table.HeaderCell>SKU</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Location", bn: "লোকেশন" })}</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Reason", bn: "কারণ" })}</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {done.not_applied.slice(0, SHOWN_ROWS).map((r) => (
                    <Table.Row key={r.line}>
                      <Table.Cell>{r.line}</Table.Cell>
                      <Table.Cell>{r.sku}</Table.Cell>
                      <Table.Cell>{r.location}</Table.Cell>
                      <Table.Cell>{t(problemText(r.problem))}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </ScrollTable>
              <More shown={SHOWN_ROWS} total={done.not_applied.length} />
              <div>
                <Button
                  size="small"
                  isLoading={previewRest.isPending}
                  disabled={busy}
                  onClick={() => done.rest && previewRest.mutate(done.rest)}
                >
                  {t({ en: "Preview these rows again", bn: "এই সারিগুলোর প্রিভিউ আবার দেখুন" })}
                </Button>
              </div>
            </>
          )}
          {issues.length > 0 && (
            <Help
              en={`${issues.length} rows were not used. Fix them in the file and upload only those rows.`}
              bn={`${issues.length}টি সারি ব্যবহার হয়নি। ফাইলে ঠিক করে শুধু ওই সারিগুলো আপলোড করুন।`}
            />
          )}
        </Container>
      )}

      {recount.length > 0 && (
        <Container className="flex flex-col gap-y-2 px-6 py-4">
          <Text weight="plus">
            {t({
              en: `Count these ${recount.length} rows again and upload only them:`,
              bn: `এই ${recount.length}টি সারি আবার গুনুন এবং শুধু এগুলো আপলোড করুন:`,
            })}
          </Text>
          <ScrollTable label={{ en: "Rows to count again", bn: "যে সারিগুলো আবার গুনতে হবে" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>SKU</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Location", bn: "লোকেশন" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Reason", bn: "কারণ" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {recount.slice(0, SHOWN_ROWS).map((r) => (
                <Table.Row key={`${r.sku}-${r.location_id}`}>
                  <Table.Cell>{r.sku}</Table.Cell>
                  <Table.Cell>{r.location}</Table.Cell>
                  <Table.Cell>{t(problemText(r.problem))}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
          <More shown={SHOWN_ROWS} total={recount.length} />
          <div>
            <Button size="small" variant="secondary" onClick={() => setRecount([])}>
              {t({ en: "Dismiss this list", bn: "এই তালিকা সরিয়ে দিন" })}
            </Button>
          </div>
        </Container>
      )}

      {issues.length > 0 && (
        <Container className="divide-y p-0">
          <PageHeader
            title={{ en: "Rows with a problem (skipped)", bn: "সমস্যাযুক্ত সারি (বাদ যাবে)" }}
            langSwitch={false}
            level="h2"
          />
          <ScrollTable
            label={{ en: "Rows with a problem (skipped)", bn: "সমস্যাযুক্ত সারি (বাদ যাবে)" }}
          >
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Line", bn: "লাইন" })}</Table.HeaderCell>
                <Table.HeaderCell>SKU</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Problem", bn: "সমস্যা" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "In the file", bn: "ফাইলে লেখা" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {issues.slice(0, SHOWN_ROWS).map((i) => (
                <Table.Row key={`${i.line}-${i.problem}`}>
                  <Table.Cell>{i.line}</Table.Cell>
                  <Table.Cell>{i.sku}</Table.Cell>
                  <Table.Cell>{t(problemText(i.problem))}</Table.Cell>
                  <Table.Cell>{i.value || "—"}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
          <More shown={SHOWN_ROWS} total={issues.length} />
        </Container>
      )}

      {sheet && p && (
        <>
          <Container className="divide-y p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
              <div className="flex flex-col gap-y-2">
                <Text weight="plus">{sheet.name}</Text>
                <div className="flex flex-wrap gap-2">
                  <Badge size="2xsmall" color={p.changes.length ? "blue" : "grey"}>
                    {t({
                      en: `${p.changes.length} will change`,
                      bn: `${p.changes.length}টি বদলাবে`,
                    })}
                  </Badge>
                  <Badge size="2xsmall" color={raised ? "orange" : "grey"}>
                    {t({ en: `${raised} go up`, bn: `${raised}টির স্টক বাড়বে` })}
                  </Badge>
                  <Badge size="2xsmall" color="grey">
                    {t({
                      en: `${p.unchanged} already correct`,
                      bn: `${p.unchanged}টি আগে থেকেই ঠিক`,
                    })}
                  </Badge>
                  <Badge size="2xsmall" color={issues.length ? "red" : "grey"}>
                    {t({
                      en: `${issues.length} rows with a problem`,
                      bn: `${issues.length}টি সারিতে সমস্যা`,
                    })}
                  </Badge>
                </div>
                <Help
                  en="Nothing is saved yet. Rows with a problem are skipped; the other rows are applied."
                  bn="এখনো কিছু সেভ হয়নি। সমস্যাযুক্ত সারি বাদ যাবে; বাকি সারিগুলো আপডেট হবে।"
                />
                <Text size="small" weight="plus">
                  {t(COUNT_WARNING)}
                </Text>
              </div>
              <div className="flex gap-2">
                <Button
                  size="small"
                  variant="secondary"
                  // Not while the count is being saved.
                  disabled={busy}
                  onClick={() => {
                    setSheet(undefined);
                    setIssues([]);
                  }}
                >
                  {t({ en: "Cancel", bn: "বাতিল" })}
                </Button>
                <Button
                  size="small"
                  disabled={busy || !p.changes.length}
                  isLoading={apply.isPending || previewRest.isPending}
                  onClick={confirmApply}
                >
                  {t({
                    en: `Update ${p.changes.length} stock quantities`,
                    bn: `${p.changes.length}টি স্টকের পরিমাণ আপডেট করুন`,
                  })}
                </Button>
              </div>
            </div>
          </Container>

          {p.changes.length > 0 && (
            <Container className="divide-y p-0">
              <PageHeader
                title={{ en: "Changes", bn: "যা বদলাবে" }}
                langSwitch={false}
                level="h2"
              />
              <ScrollTable label={{ en: "Changes", bn: "যা বদলাবে" }}>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>SKU</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Product", bn: "পণ্য" })}</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Location", bn: "লোকেশন" })}</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">
                      {t({ en: "Now", bn: "এখন" })}
                    </Table.HeaderCell>
                    <Table.HeaderCell className="text-right">
                      {t({ en: "Counted", bn: "গোনা হয়েছে" })}
                    </Table.HeaderCell>
                    <Table.HeaderCell className="text-right">
                      {t({ en: "Difference", bn: "পার্থক্য" })}
                    </Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {p.changes.slice(0, SHOWN_ROWS).map((c) => (
                    <Table.Row key={`${c.sku}-${c.location_id}`}>
                      <Table.Cell>{c.sku}</Table.Cell>
                      <Table.Cell>{c.title}</Table.Cell>
                      <Table.Cell>
                        <span className="flex flex-wrap items-center gap-x-2">
                          {c.location}
                          {p.not_sold.includes(c.location_id) && (
                            <Badge size="2xsmall" color="orange">
                              {t(NOT_SOLD)}
                            </Badge>
                          )}
                        </span>
                      </Table.Cell>
                      <Table.Cell className="text-right">{c.from}</Table.Cell>
                      <Table.Cell className="text-right">{c.to}</Table.Cell>
                      <Table.Cell className="text-right">
                        {raisesStock(c) ? (
                          <Badge size="2xsmall" color="orange">
                            {t({
                              en: `${difference(c)} goes up`,
                              bn: `${difference(c)} স্টক বাড়বে`,
                            })}
                          </Badge>
                        ) : (
                          difference(c)
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </ScrollTable>
              <More shown={SHOWN_ROWS} total={p.changes.length} />
            </Container>
          )}
        </>
      )}
    </div>
  );
};

/** "Showing the first 200 of 1,180": the tables stay short, the totals above count every row. */
function More({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return (
    <div className="px-6 py-3">
      <Help
        en={`Showing the first ${shown} of ${total}. All ${total} are included.`}
        bn={`${total}টির মধ্যে প্রথম ${shown}টি দেখানো হচ্ছে। সব ${total}টিই ধরা হবে।`}
      />
    </div>
  );
}

export const config = defineRouteConfig({ label: "Stock count", nested: "/inventory" });

export default StockCountPage;
