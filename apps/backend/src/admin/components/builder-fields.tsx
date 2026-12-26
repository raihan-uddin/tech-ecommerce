import { Badge, Button, Input, Label, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLang, type Text as Pair } from "../lib/i18n";
import { apiGet, errorText } from "../lib/sdk";
import { Help, SearchInput } from "./notices";

/** The form parts of the Builder rules screen (issues 566, 606), shared by its tabs. */

export type Variant = { id: string; title: string; product_title: string; sku: string | null };

/** What a product picker needs besides its own slot. */
export type Picks = {
  nameOf: (id: string | null) => string | undefined;
  isGone: (id: string | null) => boolean;
  onPicked: (variant: Variant | null) => void;
};

export const label = (v: Variant) =>
  `${v.product_title}${v.title && v.title !== v.product_title && v.title !== "Default" ? ` · ${v.title}` : ""}${v.sku ? ` (${v.sku})` : ""}`;

export const num = (v: string) => (v.trim() === "" ? Number.NaN : Number(v));
export const show = (n: number) => (Number.isFinite(n) ? String(n) : "");

export function NumberField({
  id,
  label,
  help,
  value,
  onChange,
  disabled,
  step,
  className,
}: {
  id: string;
  label: Pair;
  help?: Pair;
  value: number;
  onChange: (n: number) => void;
  disabled: boolean;
  step?: number;
  className?: string;
}) {
  const { t } = useLang();
  return (
    <div className={`flex min-w-40 flex-col gap-y-1 ${className ?? ""}`}>
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      <Input
        id={id}
        type="number"
        size="small"
        inputMode="decimal"
        step={step ?? 1}
        min={0}
        disabled={disabled}
        value={show(value)}
        onChange={(e) => onChange(num(e.target.value))}
      />
      {help && <Help {...help} />}
    </div>
  );
}

export function Section({
  title,
  help,
  children,
}: {
  title: Pair;
  help: Pair;
  children: React.ReactNode;
}) {
  const { t } = useLang();
  return (
    <section className="flex flex-col gap-y-3 px-6 py-4" aria-label={t(title)}>
      <div>
        <Text weight="plus">{t(title)}</Text>
        <Help {...help} />
      </div>
      {children}
    </section>
  );
}

/** Searches the catalogue by name or SKU and picks one variant (or none). */
export function VariantPicker({
  id,
  label,
  help,
  value,
  name,
  gone,
  disabled,
  onPick,
}: {
  id: string;
  label: Pair;
  help?: Pair;
  value: string | null;
  name: string | undefined;
  /** The saved product was deleted since: say so, the rest of the screen can still be saved. */
  gone?: boolean;
  disabled: boolean;
  onPick: (variant: Variant | null) => void;
}) {
  const { t } = useLang();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const found = useQuery({
    queryKey: ["builder-variants", q],
    queryFn: () => apiGet<{ variants: Variant[] }>("/admin/builder/variants", { q }),
    enabled: q.length >= 2 && !disabled,
  });
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        {value && gone ? (
          <Badge size="small" color="red">
            {t({
              en: "This product no longer exists: choose another one",
              bn: "এই পণ্যটি আর নেই: অন্য একটি বাছুন",
            })}
          </Badge>
        ) : value ? (
          <Badge size="small" color="green">
            {name ?? value}
          </Badge>
        ) : (
          <Badge size="small" color="orange">
            {t({ en: "Not set", bn: "ঠিক করা নেই" })}
          </Badge>
        )}
        {value && !disabled && (
          <Button size="small" variant="transparent" type="button" onClick={() => onPick(null)}>
            {t({ en: "Clear", bn: "সরান" })}
          </Button>
        )}
      </div>
      {!disabled && (
        <SearchInput
          id={id}
          size="small"
          placeholder={t({ en: "Search a product by name or SKU", bn: "নাম বা SKU দিয়ে পণ্য খুঁজুন" })}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      {found.data && q.length >= 2 && (
        <ul className="border-ui-border-base max-h-48 overflow-auto rounded border">
          {found.data.variants.length === 0 && (
            <li className="px-3 py-2">
              <Help en="No product found." bn="কোনো পণ্য পাওয়া যায়নি।" />
            </li>
          )}
          {found.data.variants.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                className="hover:bg-ui-bg-base-hover w-full px-3 py-1.5 text-left text-sm"
                onClick={() => {
                  onPick(v);
                  setText("");
                  setQ("");
                }}
              >
                {v.product_title}
                {v.title && v.title !== "Default" && v.title !== v.product_title
                  ? ` · ${v.title}`
                  : ""}
                {v.sku ? ` (${v.sku})` : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.isError && (
        <Text size="small" className="text-ui-fg-error" role="alert">
          {t(errorText(found.error))}
        </Text>
      )}
      {help && <Help {...help} />}
    </div>
  );
}
