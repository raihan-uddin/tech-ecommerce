import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Button, FocusModal, Heading, Text } from "@medusajs/ui";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { NEEDS_COST_VIEW } from "../../lib/price-margin-text";
import {
  IMPORT_RUNNING_TEXT,
  importMoreText,
  importProblemText,
} from "../../lib/product-import-problems";
import { useLang } from "../lib/i18n";
import { NOTHING_IMPORTED, watchImports, type ImportNotice } from "../lib/import-check";
import { errorText } from "../lib/sdk";

const TITLE = { en: "Nothing was imported", bn: "কিছুই ইমপোর্ট করা হয়নি" };
const WHAT_TO_DO = {
  en: "Nothing in the shop was changed. Correct the file, then choose it again.",
  bn: "দোকানের কিছুই বদলায়নি। ফাইলটি ঠিক করে আবার বেছে নিন।",
};
const NO_COSTS = errorText(new Error(NEEDS_COST_VIEW));

/**
 * Why a product CSV file was refused (issue 1964): all problems in a dialog that stays until staff
 * close it. Drawn (as nothing) in the product list, which stays open under Medusa's import drawer.
 */
const ProductImportCheckWidget = () => {
  const { lang, t } = useLang();
  const [notice, setNotice] = useState<ImportNotice | null>(null);
  const [copied, setCopied] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const text = useRef(t);
  text.current = t;

  useEffect(
    () =>
      watchImports((next) => {
        flushSync(() => {
          setCopied(false);
          setNotice(next);
        });
        return content.current ? text.current(NOTHING_IMPORTED) : null;
      }),
    [],
  );

  const refusal = notice && "refusal" in notice ? notice.refusal : null;
  const lines = refusal
    ? [
        ...refusal.problems.map((p) => t(importProblemText(p))),
        ...(refusal.more ? [t(importMoreText(refusal.more))] : []),
      ]
    : [];
  const noCosts = notice && "noCosts" in notice;
  const summary = t(refusal ? WHAT_TO_DO : noCosts ? NO_COSTS : IMPORT_RUNNING_TEXT);
  const copy = async () => {
    await navigator.clipboard.writeText([t(TITLE), summary, "", ...lines].join("\n"));
    setCopied(true);
  };

  return (
    <FocusModal open={!!notice} onOpenChange={(open) => !open && setNotice(null)}>
      <FocusModal.Content
        ref={content}
        lang={lang}
        // It stays until staff close it: a click beside it, or on a pop-up, does nothing.
        onInteractOutside={(e) => e.preventDefault()}
        className="inset-x-2 inset-y-auto top-1/2 mx-auto max-h-[calc(100%-16px)] max-w-2xl -translate-y-1/2"
      >
        <div className="border-ui-border-base flex flex-col gap-y-1 border-b px-6 py-4">
          <FocusModal.Title asChild>
            <Heading level="h2">{t(TITLE)}</Heading>
          </FocusModal.Title>
          <FocusModal.Description asChild>
            <Text size="small" className="text-ui-fg-subtle">
              {summary}
            </Text>
          </FocusModal.Description>
        </div>
        {lines.length ? (
          <FocusModal.Body
            // Reachable with the keyboard, so that a long list can be scrolled.
            tabIndex={0}
            role="group"
            aria-label={t(TITLE)}
            className="overflow-y-auto px-6 py-4"
          >
            <ul className="flex list-disc flex-col gap-y-3 pl-4">
              {lines.map((line, i) => (
                <li key={i}>
                  <Text size="small" className="break-words">
                    {line}
                  </Text>
                </li>
              ))}
            </ul>
          </FocusModal.Body>
        ) : null}
        <FocusModal.Footer>
          {refusal ? (
            <Button size="small" variant="secondary" onClick={copy}>
              {t(
                copied
                  ? { en: "Copied", bn: "কপি হয়েছে" }
                  : { en: "Copy list", bn: "তালিকা কপি করুন" },
              )}
            </Button>
          ) : null}
          <FocusModal.Close asChild>
            <Button size="small">{t({ en: "Close", bn: "বন্ধ করুন" })}</Button>
          </FocusModal.Close>
        </FocusModal.Footer>
      </FocusModal.Content>
    </FocusModal>
  );
};

export const config = defineWidgetConfig({ zone: "product.list.after" });

export default ProductImportCheckWidget;
