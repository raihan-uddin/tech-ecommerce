import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import {
  Badge,
  Button,
  Checkbox,
  Container,
  Label,
  Switch,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Help, PageHeader } from "../components/notices";
import {
  CHECK_REASONS,
  NOTE_MAX,
  REASON_LABEL,
  reasonLabel,
  type CheckInfo,
  type CheckReason,
  type TwinInfo,
} from "../lib/checks";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

const LINK = "text-ui-fg-interactive-hover hover:underline";

type Response = {
  check: (CheckInfo & { status: "open" | "checked" }) | null;
  twins: TwinInfo[];
};

/**
 * Staff data check on the product page: a banner when someone flagged this product (reasons and
 * note) or when another product looks the same, with "Mark as checked", and "Flag for check" on
 * any product. Staff only: the check is kept outside product metadata, so the website never
 * sees it. Reading needs `catalogue.view`; writing `catalogue.edit_content` or `catalogue.edit`
 * (setting the product to draft needs `catalogue.edit`). The server enforces all of it.
 */
const ProductCheckWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can, canAny } = usePermissions();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState<CheckReason[]>([]);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState(false);

  const canRead = can("catalogue.view");
  const canWrite = canAny("catalogue.edit_content", "catalogue.edit");
  const q = useQuery({
    queryKey: ["product-check", product.id],
    queryFn: () => apiGet<Response>("/admin/product-checks", { product_id: product.id }),
    enabled: canRead,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["product-check", product.id] });
    qc.invalidateQueries({ queryKey: ["products-overview"] });
    qc.invalidateQueries({ queryKey: ["product", product.id] });
  };
  const flag = useMutation({
    mutationFn: () =>
      apiPost(`/admin/products/${product.id}/check`, {
        reasons,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(draft ? { draft: true } : {}),
      }),
    onSuccess: () => {
      toast.success(t({ en: "Flagged for check", bn: "যাচাইয়ের জন্য চিহ্নিত হয়েছে" }));
      setOpen(false);
      setReasons([]);
      setNote("");
      setDraft(false);
      refresh();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const resolve = useMutation({
    mutationFn: () => apiPost(`/admin/products/${product.id}/check/resolve`, {}),
    onSuccess: () => {
      toast.success(t({ en: "Marked as checked", bn: "যাচাই হয়েছে বলে চিহ্নিত" }));
      refresh();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (!canRead) return null;
  const check = q.data?.check?.status === "open" ? q.data.check : null;
  const twins = q.data?.twins ?? [];

  return (
    <Container className="divide-y p-0">
      {(check || twins.length > 0) && (
        <div className="flex flex-col gap-y-3 bg-ui-bg-subtle px-6 py-4" role="status">
          {check && (
            <div className="flex flex-col gap-y-2">
              <PageHeader
                level="h2"
                langSwitch={false}
                title={{ en: "Needs a check", bn: "যাচাই দরকার" }}
              />
              <div className="flex flex-wrap gap-1">
                {check.reasons.map((r) => (
                  <Badge key={r} size="2xsmall" color="orange">
                    {t(reasonLabel(r))}
                  </Badge>
                ))}
              </div>
              {check.note && <Text size="small">{check.note}</Text>}
              {canWrite && (
                <div>
                  <Button
                    size="small"
                    variant="secondary"
                    isLoading={resolve.isPending}
                    onClick={() => resolve.mutate()}
                  >
                    {t({ en: "Mark as checked", bn: "যাচাই হয়েছে" })}
                  </Button>
                </div>
              )}
            </div>
          )}
          {twins.length > 0 && (
            <div className="flex flex-col gap-y-1">
              <Text size="small" weight="plus">
                {t({ en: "Possible duplicates", bn: "সম্ভাব্য একই পণ্য" })}
              </Text>
              <ul className="list-disc pl-5">
                {twins.map((w) => (
                  <li key={w.id}>
                    <Link to={`/products/${w.id}`} className={LINK}>
                      {w.title}
                    </Link>
                  </li>
                ))}
              </ul>
              <Help
                en="Same model code or same name as this product. Keep one and remove or fix the other."
                bn="এই পণ্যের সাথে মডেল কোড বা নাম একই। একটি রাখুন, অন্যটি মুছুন বা ঠিক করুন।"
              />
            </div>
          )}
        </div>
      )}
      {canWrite && (
        <div className="flex flex-col gap-y-3 px-6 py-3">
          {!open ? (
            <div>
              <Button size="small" variant="secondary" onClick={() => setOpen(true)}>
                {t({ en: "Flag for check", bn: "যাচাইয়ের জন্য চিহ্নিত করুন" })}
              </Button>
            </div>
          ) : (
            <>
              <Text size="small" weight="plus">
                {t({ en: "What needs checking?", bn: "কী যাচাই করতে হবে?" })}
              </Text>
              <div className="flex flex-col gap-y-2">
                {CHECK_REASONS.map((r) => (
                  <div key={r} className="flex items-center gap-x-2">
                    <Checkbox
                      id={`check-${r}`}
                      checked={reasons.includes(r)}
                      onCheckedChange={(on) =>
                        setReasons(on === true ? [...reasons, r] : reasons.filter((x) => x !== r))
                      }
                    />
                    <Label htmlFor={`check-${r}`}>{t(REASON_LABEL[r])}</Label>
                  </div>
                ))}
              </div>
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="check-note">{t({ en: "Note", bn: "নোট" })}</Label>
                <Textarea
                  id="check-note"
                  value={note}
                  maxLength={NOTE_MAX}
                  onChange={(e) => setNote(e.target.value)}
                />
                <Help
                  en="Only staff see this. Say what you need to know."
                  bn="শুধু স্টাফ দেখবে। কী জানা দরকার তা লিখুন।"
                />
              </div>
              {can("catalogue.edit") && (
                <div className="flex items-center gap-x-2">
                  <Switch
                    className="shrink-0"
                    id="check-draft"
                    checked={draft}
                    onCheckedChange={setDraft}
                  />
                  <Label htmlFor="check-draft">
                    {t({
                      en: "Also take it off the website (draft)",
                      bn: "ওয়েবসাইট থেকেও সরান (খসড়া)",
                    })}
                  </Label>
                </div>
              )}
              <div className="flex gap-x-2">
                <Button
                  size="small"
                  disabled={reasons.length === 0}
                  isLoading={flag.isPending}
                  onClick={() => flag.mutate()}
                >
                  {t({ en: "Flag", bn: "চিহ্নিত করুন" })}
                </Button>
                <Button size="small" variant="transparent" onClick={() => setOpen(false)}>
                  {t({ en: "Cancel", bn: "বাতিল" })}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.before" });

export default ProductCheckWidget;
