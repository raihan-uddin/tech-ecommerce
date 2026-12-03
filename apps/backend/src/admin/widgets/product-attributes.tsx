import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import {
  Button,
  Checkbox,
  Container,
  Heading,
  Input,
  Label,
  Select,
  Text,
  toast,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiPending, Help } from "../components/notices";
import {
  attributesBody,
  fieldError,
  toField,
  type AttributeDef,
  type AttributeValue,
  type FieldValue,
} from "../lib/catalogue";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorMessage, isApiMissing } from "../lib/sdk";

type Payload = { attributes: AttributeDef[]; values: AttributeValue[] };
const EMPTY = "__empty";

function Field(props: {
  def: AttributeDef;
  value: FieldValue;
  disabled: boolean;
  onChange: (v: FieldValue) => void;
}) {
  const { def, value, disabled, onChange } = props;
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
            <Text size="small">{o.label.en}</Text>
          </label>
        ))}
      </div>
    );
  }
  if (def.type === "enum" || def.type === "boolean") {
    const options =
      def.type === "boolean"
        ? [
            { value: "true", label: "Yes · হ্যাঁ" },
            { value: "false", label: "No · না" },
          ]
        : (def.options ?? []).map((o) => ({ value: o.value, label: o.label.en }));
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
  const { canAny } = usePermissions();
  const canEdit = canAny("catalogue.edit_content", "catalogue.edit");
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["product-attributes", product.id],
    queryFn: () => apiGet<Payload>(`/admin/products/${product.id}/attributes`),
    retry: (n, e) => !isApiMissing(e) && n < 2,
  });
  const [fields, setFields] = useState<Record<string, FieldValue>>({});
  useEffect(() => {
    if (!q.data) return;
    const byId = new Map(q.data.values.map((v) => [v.attribute_id, v]));
    setFields(Object.fromEntries(q.data.attributes.map((d) => [d.id, toField(d, byId.get(d.id))])));
  }, [q.data]);

  const defs = q.data?.attributes ?? [];
  const errors = defs.map((d) => fieldError(d, fields[d.id] ?? null)).filter(Boolean);
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/products/${product.id}/attributes`, attributesBody(defs, fields)),
    onSuccess: () => {
      toast.success("Specifications saved");
      qc.invalidateQueries({ queryKey: ["product-attributes", product.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">Specifications · স্পেসিফিকেশন</Heading>
        <Help
          en="These values drive the category filters and the spec table."
          bn="এই তথ্য দিয়ে ক্যাটাগরির ফিল্টার ও স্পেসিফিকেশন টেবিল তৈরি হয়।"
        />
      </div>
      {q.isError && isApiMissing(q.error) ? (
        <ApiPending api="GET /admin/products/:id/attributes" />
      ) : q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{errorMessage(q.error)}</Text>
      ) : defs.length === 0 && q.data ? (
        <div className="px-6 py-4">
          <Help
            en="No specifications are set up for this product's categories yet."
            bn="এই পণ্যের ক্যাটাগরিতে এখনো কোনো স্পেসিফিকেশন ঠিক করা নেই।"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-2">
          {defs.map((d) => {
            const err = fieldError(d, fields[d.id] ?? null);
            return (
              <div key={d.id} className="flex flex-col gap-y-1">
                <Label id={`attr-${d.id}-label`} htmlFor={`attr-${d.id}`}>
                  {d.label.en}
                  {d.unit ? ` (${d.unit})` : ""}{" "}
                  <span className="text-ui-fg-muted" lang="bn">
                    · {d.label.bn}
                  </span>
                </Label>
                <Field
                  def={d}
                  value={fields[d.id] ?? null}
                  disabled={!canEdit}
                  onChange={(v) => setFields({ ...fields, [d.id]: v })}
                />
                {err && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {err}
                  </Text>
                )}
              </div>
            );
          })}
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
            Save specifications
          </Button>
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.after" });

export default ProductAttributesWidget;
