import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Checkbox, Container, Input, Label, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help } from "../components/notices";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

interface ProductSummary {
  id: string;
  title: string;
  handle?: string | null;
}

/**
 * "Discontinued by the maker" + successor redirect on the product page (#314, #179).
 * A flag, not a status (`metadata.manufacturer_discontinued`, lead decision 3 Dec): the product
 * stays on sale while there is stock; the website shows a note, links to `metadata.successor_id`
 * when set, and hides "Notify me" once it has sold out. When `metadata.redirect_to_successor` is
 * also ticked, visitors are sent to the successor (301/308). Saved through
 * `POST /admin/products/:id/discontinued` (`catalogue.edit`), which validates, audits, and
 * refreshes the website.
 */
const ProductDiscontinuedWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const editable = can("catalogue.edit");

  const meta = (product.metadata ?? {}) as Record<string, unknown>;
  const initialDiscontinued = meta.manufacturer_discontinued === true;
  const initialSuccessorId =
    typeof meta.successor_id === "string" && meta.successor_id.trim()
      ? meta.successor_id.trim()
      : null;
  const initialRedirect = meta.redirect_to_successor === true;

  const [discontinued, setDiscontinued] = useState(initialDiscontinued);
  const [successorId, setSuccessorId] = useState<string | null>(initialSuccessorId);
  const [successorTitle, setSuccessorTitle] = useState<string | null>(null);
  const [redirect, setRedirect] = useState(initialRedirect);
  const [query, setQuery] = useState("");

  useEffect(() => {
    setDiscontinued(initialDiscontinued);
    setSuccessorId(initialSuccessorId);
    setRedirect(initialRedirect);
    if (!initialSuccessorId) setSuccessorTitle(null);
  }, [product.id, initialDiscontinued, initialSuccessorId, initialRedirect]);

  const selectedProduct = useQuery({
    queryKey: ["product-successor", successorId],
    enabled: Boolean(successorId),
    queryFn: () =>
      apiGet<{ product?: ProductSummary }>(`/admin/products/${successorId}`, {
        fields: "id,title,handle",
      }),
  });

  const resolvedTitle = selectedProduct.data?.product?.title ?? successorTitle ?? successorId ?? "";

  const search = useQuery({
    queryKey: ["product-successor-search", query.trim()],
    enabled: editable && query.trim().length >= 2,
    queryFn: () =>
      apiGet<{ products?: ProductSummary[] }>("/admin/products", {
        q: query.trim(),
        status: "published",
        limit: 8,
        fields: "id,title,handle",
      }),
  });

  const matches = (search.data?.products ?? []).filter((p) => p.id !== product.id);
  const canRedirect = discontinued && Boolean(successorId);
  const dirty =
    discontinued !== initialDiscontinued ||
    successorId !== initialSuccessorId ||
    redirect !== initialRedirect;

  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/products/${product.id}/discontinued`, {
        manufacturer_discontinued: discontinued,
        successor_id: successorId,
        redirect_to_successor: canRedirect ? redirect : false,
      }),
    onSuccess: () => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const onDiscontinuedChange = (on: boolean) => {
    setDiscontinued(on);
    if (!on) setRedirect(false);
  };

  const onSelectSuccessor = (chosen: ProductSummary) => {
    setSuccessorId(chosen.id);
    setSuccessorTitle(chosen.title);
    setQuery("");
  };

  const onClearSuccessor = () => {
    setSuccessorId(null);
    setSuccessorTitle(null);
    setRedirect(false);
  };

  return (
    <Container className="flex flex-col gap-y-4 px-6 py-4">
      <div className="flex items-center justify-between gap-x-4">
        <div>
          <Label htmlFor="manufacturer_discontinued">
            {t({ en: "Discontinued by the maker", bn: "নির্মাতা এই মডেলের উৎপাদন বন্ধ করেছে" })}
          </Label>
          <Help
            en="Stays on sale while you have stock. The website says it is a discontinued model, and “Notify me” is hidden once it sells out."
            bn="স্টক থাকা পর্যন্ত বিক্রি চলবে। ওয়েবসাইটে লেখা থাকবে মডেলটির উৎপাদন বন্ধ, আর স্টক শেষ হলে “স্টকে এলে জানান” দেখাবে না।"
          />
        </div>
        <Switch
          id="manufacturer_discontinued"
          checked={discontinued}
          disabled={!editable || save.isPending}
          onCheckedChange={onDiscontinuedChange}
        />
      </div>

      <div className="flex flex-col gap-y-2 border-t border-ui-border-base pt-3">
        <Label htmlFor="successor_product_search">
          {t({ en: "Successor product", bn: "পরবর্তী (নতুন) মডেল" })}
        </Label>
        {successorId ? (
          <div className="flex items-center justify-between gap-x-2 rounded-md border border-ui-border-base px-3 py-2">
            <Text size="small" className="truncate font-medium">
              {resolvedTitle}
            </Text>
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={!editable || save.isPending}
              onClick={onClearSuccessor}
            >
              {t({ en: "Clear", bn: "মুছুন" })}
            </Button>
          </div>
        ) : (
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "None selected", bn: "কোনোটি নির্বাচন করা হয়নি" })}
          </Text>
        )}

        <Input
          id="successor_product_search"
          type="search"
          value={query}
          disabled={!editable || save.isPending}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t({
            en: "Search published products by title…",
            bn: "প্রকাশিত পণ্যের নাম লিখুন…",
          })}
        />

        {query.trim().length >= 2 && (
          <ul
            role="listbox"
            className="max-h-48 overflow-y-auto rounded-md border border-ui-border-base divide-y divide-ui-border-base"
          >
            {search.isLoading ? (
              <li className="px-3 py-2 text-xs text-ui-fg-subtle">
                {t({ en: "Searching…", bn: "খোঁজা হচ্ছে…" })}
              </li>
            ) : matches.length === 0 ? (
              <li className="px-3 py-2 text-xs text-ui-fg-subtle">
                {t({ en: "No published products found.", bn: "কোনো প্রকাশিত পণ্য পাওয়া যায়নি।" })}
              </li>
            ) : (
              matches.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="w-full px-3 py-2 text-left text-xs hover:bg-ui-bg-base-hover"
                    onClick={() => onSelectSuccessor(item)}
                  >
                    {item.title}
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>

      <div className="flex items-start gap-x-2 border-t border-ui-border-base pt-3">
        <Checkbox
          id="redirect_to_successor"
          checked={canRedirect && redirect}
          disabled={!editable || !canRedirect || save.isPending}
          onCheckedChange={(v) => setRedirect(v === true)}
        />
        <div className="flex flex-col gap-y-0.5">
          <Label htmlFor="redirect_to_successor">
            {t({
              en: "Send visitors to the successor (301)",
              bn: "ভিজিটরদের পরবর্তী মডেলে পাঠান (301)",
            })}
          </Label>
          <Help
            en="Enabled only when discontinued and a successor is chosen. Permanently redirects the product URL and removes it from the sitemap."
            bn="শুধু বন্ধ ঘোষিত এবং পরবর্তী মডেল নির্বাচিত থাকলে সক্রিয় হয়। পণ্যের URL স্থায়ীভাবে রিডাইরেক্ট করে এবং সাইটম্যাপ থেকে বাদ দেয়।"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          type="button"
          size="small"
          disabled={!editable || !dirty || save.isPending}
          isLoading={save.isPending}
          onClick={() => save.mutate()}
        >
          {t({ en: "Save", bn: "সেভ করুন" })}
        </Button>
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.side.after" });

export default ProductDiscontinuedWidget;
