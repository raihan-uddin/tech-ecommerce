import { Button, Text, toast } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent } from "react";
import { useLang } from "../lib/i18n";
import { apiPost, errorText } from "../lib/sdk";

type Report = {
  dry_run: boolean;
  updated: number;
  unchanged: number;
  errors: { line: number; ref: string; error: string }[];
};

/**
 * "Import specs from a CSV file" (issue 1080) on the products overview: spec values for many
 * products at once. "Check" reports every row without saving; "Import" saves the good rows. The
 * server checks each value like the product's spec editor and says which line it refused and why.
 */
export function SpecImportCard({ onDone }: { onDone: () => void }) {
  const { t } = useLang();
  const [csv, setCsv] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const run = useMutation({
    mutationFn: (dry_run: boolean) => apiPost<Report>("/admin/spec-import", { csv, dry_run }),
    onSuccess: (r) => {
      setReport(r);
      if (!r.dry_run) {
        toast.success(
          t({
            en: `Specs saved for ${r.updated} products`,
            bn: `${r.updated}টি পণ্যের স্পেসিফিকেশন সেভ হয়েছে`,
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
  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <Text weight="plus" size="small">
        {t({ en: "Import specs from a CSV file", bn: "CSV ফাইল থেকে স্পেসিফিকেশন ইমপোর্ট" })}
      </Text>
      <Text size="small" className="text-ui-fg-subtle">
        {t({
          en: "First column handle (or sku), then one column per attribute key, e.g. handle,resolution_mp,lens. One product per line. An empty cell keeps the value, - clears it, several values are written a|b, yes/no for on/off. At most 2000 lines.",
          bn: "প্রথম কলাম handle (অথবা sku), তারপর প্রতিটি অ্যাট্রিবিউট কী-এর জন্য একটি কলাম, যেমন handle,resolution_mp,lens। প্রতি লাইনে একটি পণ্য। ফাঁকা ঘর আগের মান রাখে, - মান মুছে দেয়, একাধিক মান a|b লিখুন, চালু/বন্ধের জন্য yes/no। সর্বোচ্চ 2000 লাইন।",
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
        placeholder={"handle,resolution_mp,lens,audio\nhikvision-ds-2cd1023g2,2,2.8mm,no"}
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
          disabled={
            !csv.trim() || run.isPending || !report || !report.dry_run || report.updated === 0
          }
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
                  en: `Checked: ${report.updated} products to update, ${report.unchanged} already as written, ${report.errors.length} lines refused. Nothing is saved yet.`,
                  bn: `যাচাই: ${report.updated}টি পণ্য আপডেট হবে, ${report.unchanged}টি আগে থেকেই একই, ${report.errors.length}টি লাইন বাতিল। এখনো কিছু সেভ হয়নি।`,
                })
              : t({
                  en: `Saved: ${report.updated} products updated, ${report.unchanged} already as written. ${report.errors.length} lines were refused.`,
                  bn: `সেভ হয়েছে: ${report.updated}টি পণ্য আপডেট, ${report.unchanged}টি আগে থেকেই একই। ${report.errors.length}টি লাইন বাতিল হয়েছে।`,
                })}
          </Text>
          {report.errors.slice(0, 50).map((e) => (
            <Text key={`${e.line}-${e.ref}`} size="small" className="text-ui-fg-error">
              {t({ en: `Line ${e.line}`, bn: `লাইন ${e.line}` })}: {e.ref || "—"}:{" "}
              {t(errorText(new Error(e.error)))}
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
