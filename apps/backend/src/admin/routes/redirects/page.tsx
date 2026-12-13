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
import { useState, type FormEvent } from "react";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { useLang } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../../lib/sdk";

// Redirects (technical-seo-spec §2; issue 261): old path → new path, answered with a 301 by the
// storefront; or a path marked gone, answered with a 410 (issue 517). Viewing needs `content.view`; adding and deleting need `content.publish` (the
// server checks both and writes the audit entry).

type Redirect = { id: string; from_path: string; to_path: string | null; type: "301" | "410" };
const PAGE = 50;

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
        <Table>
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
            {list.data && !list.data.redirects.length && (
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
        </Table>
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
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Redirects", icon: ArrowUturnLeft });

export default RedirectsPage;
