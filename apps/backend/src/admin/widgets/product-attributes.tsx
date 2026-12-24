import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Checkbox, Container, Input, Label, Select, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, PageHeader } from "../components/notices";
import {
  attributesBody,
  enumChoices,
  fieldError,
  toField,
  type AttributeDef,
  type AttributeValue,
  type FieldValue,
} from "../lib/catalogue";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type Payload = {
  attributes: AttributeDef[];
  /** The door fields (issue 606) of a product that has none filled in yet. */
  door_attributes: AttributeDef[];
  /** Attribute ids this role may only look at. */
  read_only: string[];
  values: AttributeValue[];
};
const EMPTY = "__empty";

function Field(props: {
  def: AttributeDef;
  value: FieldValue;
  disabled: boolean;
  onChange: (v: FieldValue) => void;
}) {
  const { def, value, disabled, onChange } = props;
  const { t } = useLang();
  const id = `attr-${def.id}`;
  if (def.type === "enum_multi") {
    const list = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-labelledby={`${id}-label`}>
        {def.options?.map((o) => (
          <label key={o.value} className="flex items-center gap-x-2">
            <Checkbox
              checked={list.includes(o.value)}
              disabled={disabled}
              onCheckedChange={(c) =>
                onChange(c ? [...list, o.value] : list.filter((v) => v !== o.value))
              }
            />
            <Text size="small">{t(o.label)}</Text>
          </label>
        ))}
      </div>
    );
  }
  if (def.type === "enum" || def.type === "boolean") {
    const options =
      def.type === "boolean"
        ? [
            { value: "true", label: t({ en: "Yes", bn: "হ্যাঁ" }) },
            { value: "false", label: t({ en: "No", bn: "না" }) },
          ]
        : enumChoices(def, value).map((o) => ({ value: o.value, label: t(o.label) }));
    const current = value === null || value === undefined ? EMPTY : String(value);
    return (
      <Select
        value={current}
        disabled={disabled}
        onValueChange={(v) =>
          onChange(v === EMPTY ? null : def.type === "boolean" ? v === "true" : v)
        }
      >
        <Select.Trigger id={id}>
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          <Select.Item value={EMPTY}>—</Select.Item>
          {options.map((o) => (
            <Select.Item key={o.value} value={o.value}>
              {o.label}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    );
  }
  return (
    <Input
      id={id}
      inputMode={def.type === "number" ? "decimal" : undefined}
      value={typeof value === "string" ? value : ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Spec values for the product's categories (#302), typed per attribute incl. multi-select. */
const ProductAttributesWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { canAny } = usePermissions();
  const canEdit = canAny("catalogue.edit_content", "catalogue.edit");
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["product-attributes", product.id],
    queryFn: () => apiGet<Payload>(`/admin/products/${product.id}/attributes`),
  });
  const [fields, setFields] = useState<Record<string, FieldValue>>({});
  useEffect(() => {
    if (!q.data) return;
    const byId = new Map(q.data.values.map((v) => [v.attribute_id, v]));
    setFields(Object.fromEntries(q.data.attributes.map((d) => [d.id, toField(d, byId.get(d.id))])));
  }, [q.data]);

  const [doorOpen, setDoorOpen] = useState(false);
  const door = q.data?.door_attributes ?? [];
  const readOnly = q.data?.read_only ?? [];
  const defs = [...(q.data?.attributes ?? []), ...(doorOpen ? door : [])];
  const errors = defs.map((d) => fieldError(d, fields[d.id] ?? null)).filter(Boolean);
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/products/${product.id}/attributes`, attributesBody(defs, fields)),
    onSuccess: () => {
      toast.success(t({ en: "Specifications saved", bn: "স্পেসিফিকেশন সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product-attributes", product.id] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Specifications", bn: "স্পেসিফিকেশন" }}
        help={{
          en: "These values drive the category filters and the spec table.",
          bn: "এই তথ্য দিয়ে ক্যাটাগরির ফিল্টার ও স্পেসিফিকেশন টেবিল তৈরি হয়।",
        }}
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : defs.length === 0 && q.data ? (
        <div className="px-6 py-4">
          <Help
            en="No specifications are set up for this product's categories yet."
            bn="এই পণ্যের ক্যাটাগরিতে এখনো কোনো স্পেসিফিকেশন সেট করা নেই।"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-2">
          {defs.map((d) => {
            const err = fieldError(d, fields[d.id] ?? null);
            return (
              <div key={d.id} className="flex flex-col gap-y-1">
                <Label id={`attr-${d.id}-label`} htmlFor={`attr-${d.id}`}>
                  {t(d.label)}
                  {d.unit ? ` (${d.unit})` : ""}
                </Label>
                <Field
                  def={d}
                  value={fields[d.id] ?? null}
                  disabled={!canEdit || readOnly.includes(d.id)}
                  onChange={(v) => setFields({ ...fields, [d.id]: v })}
                />
                {err && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {t(err)}
                  </Text>
                )}
              </div>
            );
          })}
        </div>
      )}
      {canEdit && !doorOpen && door.length > 0 && (
        <div className="flex flex-col items-start gap-y-1 px-6 py-4">
          <Button size="small" variant="secondary" onClick={() => setDoorOpen(true)}>
            {t({ en: "Show door fields", bn: "দরজার ঘরগুলো দেখান" })}
          </Button>
          <Help
            en="For a lock, bracket, exit button, power supply, backup battery or terminal: the Security builder needs them."
            bn="লক, ব্র্যাকেট, এক্সিট বাটন, পাওয়ার সাপ্লাই, ব্যাকআপ ব্যাটারি বা টার্মিনালের জন্য: সিকিউরিটি বিল্ডারের এগুলো লাগে।"
          />
        </div>
      )}
      {defs.some((d) => d.key === "door_part") && (
        <div className="px-6 py-4">
          {readOnly.length > 0 ? (
            <Help
              en="Door fields: your role can see them but not change them. Ask the Owner if something is wrong or missing."
              bn="দরজার ঘরগুলো: আপনার রোলে এগুলো দেখা যায়, কিন্তু বদলানো যায় না। কিছু ভুল বা বাদ থাকলে মালিককে বলুন।"
            />
          ) : (
            <Help
              en="Door fields: fill them in from the maker's datasheet for this exact model. If it does not say, leave the field empty: do not guess."
              bn="দরজার ঘরগুলো: ঠিক এই মডেলের প্রস্তুতকারকের ডেটাশিট দেখে পূরণ করুন। সেখানে না থাকলে ঘরটি খালি রাখুন: অনুমান করবেন না।"
            />
          )}
        </div>
      )}
      {canEdit && defs.length > 0 && (
        <div className="flex justify-end px-6 py-4">
          <Button
            size="small"
            disabled={errors.length > 0}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save specifications", bn: "স্পেসিফিকেশন সেভ করুন" })}
          </Button>
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.after" });

export default ProductAttributesWidget;
