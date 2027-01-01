"use client";

import { Alert, Badge, Button, Checkbox, Input, Select, Skeleton, Toggle } from "@technova/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPlus, IconX } from "@technova/ui/icons";
import {
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { DETAILS, PRODUCT, SCREEN_STATES, SPECS } from "../../lib/messages.ts";
import {
  attributesBody,
  attributesPath,
  DETAILS_LIMITS,
  detailsErrors,
  detailsFormFrom,
  detailsPatch,
  detailsPath,
  fieldError,
  fieldsOf,
  isDoorKey,
  isUnfilled,
  mayEditDoorFields,
  refusedAttribute,
  safetyWords,
  specLine,
  specLinesOf,
  specRowsError,
  splitSpecLine,
  storedWithoutList,
  unlisted,
  type AttributeDef,
  type Attributes,
  type DetailsError,
  type DetailsForm,
  type FieldError,
  type FieldValue,
} from "../../lib/specs.ts";
import { boxClass, ListEditor } from "../ui/index.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

/** The "Next steps" links of a new product land here (`SECTION.specs`). */
const SPECS_ID = "specs";

/**
 * The category's attributes (issue 2316): each with its type and value, empty ones marked. One
 * Save sends them all (the route replaces the whole set). Door fields stay in the Medusa admin.
 */
export function SpecsCard({ oldAdmin }: { oldAdmin: string | null }) {
  const { product } = useProduct();
  const categories = (product.categories ?? []).map((c) => c.id).sort();
  // A new category brings other attributes: read them again.
  const key = ["product-attributes", product.id, categories.join(",")];
  // Unsaved values, kept when a category save brings a new form (review of #2409): an attribute
  // the new categories still have keeps what was typed.
  const typed = useRef<Record<string, FieldValue>>({});
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<Attributes>(attributesPath(product.id)),
    enabled: categories.length > 0,
    // A card mounted anew (Load again) reads the API, never a copy that a full-replace save
    // would then write back over newer values.
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const idle = { isPending: false, error: null, saved: false };

  if (!categories.length) {
    return (
      <Card id={SPECS_ID} title={SPECS.title} save={idle}>
        <p className="text-body text-fg-secondary">{SPECS.noCategory}</p>
      </Card>
    );
  }
  // Until this card's own read is back: a copy kept from before would fill the form, and its
  // full-replace save would write old values over newer ones.
  const stale = query.isSuccess && !query.isFetchedAfterMount;
  if (query.isPending || stale || (query.isError && query.isFetching)) {
    return (
      <Card id={SPECS_ID} title={SPECS.title} save={idle}>
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">{SCREEN_STATES.loading}</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </Card>
    );
  }
  if (query.isError) {
    const state = query.error instanceof ApiError ? query.error.state : "error";
    const text = SCREEN_STATES[state];
    return (
      <Card id={SPECS_ID} title={SPECS.title} save={idle}>
        <Alert
          variant="error"
          live
          title={text.title}
          action={
            "action" in text ? (
              <Button variant="secondary" onClick={() => void query.refetch()}>
                {text.action}
              </Button>
            ) : null
          }
        >
          {text.body}
        </Alert>
      </Card>
    );
  }
  // Another category brings other attributes: a new form. A save's answer fills it in place.
  return (
    <SpecsForm
      key={key.join("|")}
      data={query.data}
      queryKey={key}
      oldAdmin={oldAdmin}
      typed={typed}
    />
  );
}

function SpecsForm({
  data,
  queryKey,
  oldAdmin,
  typed,
}: {
  data: Attributes;
  queryKey: string[];
  oldAdmin: string | null;
  typed: RefObject<Record<string, FieldValue>>;
}) {
  const { product, rights, send } = useProduct();
  const qc = useQueryClient();
  const [fields, setFields] = useState(() => {
    const kept = Object.entries(typed.current).filter(([id]) =>
      data.attributes.some((d) => d.id === id),
    );
    return { ...fieldsOf(data), ...Object.fromEntries(kept) };
  });
  const [refused, setRefused] = useState<string | null>(null);
  /** A refused stored value this card does not draw (a door field): named under the card. */
  const [refusedHidden, setRefusedHidden] = useState<AttributeDef | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const shown = data.attributes.filter((d) => !isDoorKey(d.key));
  const errors = new Map<string, FieldError>();
  for (const d of shown) {
    const e = fieldError(d, fields[d.id] ?? null);
    if (e) errors.set(d.id, e);
  }
  if (refused && !errors.has(refused)) errors.set(refused, { kind: "refused" });

  const mutation = useMutation({
    mutationFn: (sent: Record<string, FieldValue>) =>
      send<Attributes>(
        attributesPath(product.id),
        attributesBody(data.attributes, sent, data.version),
      ),
    onSuccess: (answer, sent) => {
      qc.setQueryData(queryKey, answer);
      // What was typed while the save ran stays; the rest is what the API now holds.
      const fresh = fieldsOf(answer);
      setFields((now) => {
        const next = { ...fresh };
        const still: Record<string, FieldValue> = {};
        for (const id of Object.keys(now)) {
          if (JSON.stringify(now[id]) !== JSON.stringify(sent[id])) {
            next[id] = now[id] ?? null;
            still[id] = now[id] ?? null;
          }
        }
        typed.current = still;
        return next;
      });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 400) {
        const id = refusedAttribute(e.detail, data.attributes);
        const def = data.attributes.find((d) => d.id === id);
        if (def && shown.some((d) => d.id === id)) setRefused(def.id);
        else if (def) setRefusedHidden(def);
      }
    },
  });

  function change(id: string, value: FieldValue) {
    setFields((f) => ({ ...f, [id]: value }));
    typed.current = { ...typed.current, [id]: value };
    if (refused === id) setRefused(null);
    if (mutation.isSuccess) mutation.reset();
  }

  function onSave() {
    setShowErrors(true);
    const first = shown.find((d) => errors.has(d.id));
    if (first) {
      document.getElementById(fieldId(first))?.focus();
      return;
    }
    setRefusedHidden(null);
    mutation.mutate(fields);
  }

  const empty = shown.filter((d) => isUnfilled(d, fields[d.id] ?? null)).length;
  const stored = fieldsOf(data);
  const dirty = shown.some(
    (d) => JSON.stringify(fields[d.id] ?? null) !== JSON.stringify(stored[d.id] ?? null),
  );
  // A refusal placed next to its field needs no second message under the card.
  const placed =
    mutation.error instanceof ApiError &&
    mutation.error.status === 400 &&
    (refused || refusedHidden);
  return (
    <Card
      id={SPECS_ID}
      title={SPECS.title}
      save={{
        isPending: mutation.isPending,
        error: placed ? null : mutation.error,
        saved: mutation.isSuccess,
      }}
      dirty={dirty}
      onSave={rights.text && shown.length ? onSave : undefined}
    >
      <p className="text-body-sm text-fg-secondary">
        {SPECS.help}
        {shown.length ? ` ${SPECS.emptyCount(empty, shown.length)}` : null}
      </p>
      {shown.length === 0 ? (
        <p className="text-body text-fg-secondary">{SPECS.noAttributes}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {shown.map((d) => (
            <AttributeField
              key={d.id}
              def={d}
              value={fields[d.id] ?? null}
              disabled={!rights.text || data.read_only.includes(d.id)}
              readOnly={rights.text && data.read_only.includes(d.id)}
              error={showErrors || refused === d.id ? errors.get(d.id) : undefined}
              onChange={(v) => change(d.id, v)}
            />
          ))}
        </div>
      )}
      {refusedHidden ? (
        <Alert variant="error" live title={SPECS.errors.refusedHiddenTitle}>
          {SPECS.errors.refusedHidden(refusedHidden.label.en)}
        </Alert>
      ) : null}
      {showErrors && errors.size > 0 ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {SPECS.errors.fix}
        </p>
      ) : null}
      {oldAdmin && mayEditDoorFields(data) ? (
        <div className="flex flex-col gap-1">
          <a
            href={oldAdmin}
            target="_blank"
            rel="noreferrer"
            className="text-body font-medium text-brand-primary-text underline"
          >
            {SPECS.door.link}
            <span className="sr-only">{PRODUCT.newTab}</span>
          </a>
          <p className="text-caption text-fg-muted">{SPECS.door.help}</p>
        </div>
      ) : null}
    </Card>
  );
}

const fieldId = (d: AttributeDef) => `attr-${d.id}`;

function typeText(d: AttributeDef): string {
  return d.type === "number" ? SPECS.type.number(d.unit) : SPECS.type[d.type];
}

function errorText(e: FieldError): string {
  switch (e.kind) {
    case "number":
      return SPECS.errors.number;
    case "rule":
      return SPECS.errors.rule(e.hint);
    case "not_in_list":
      return SPECS.errors.notInList(e.values);
    case "refused":
      return SPECS.errors.refused;
  }
}

/** The label with an "Empty" mark beside it; the mark is for the eye, the field says it's empty. */
function LabelText({ def, empty }: { def: AttributeDef; empty: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {def.label.en}
      {empty ? (
        <Badge variant="accent" aria-hidden="true">
          {SPECS.empty}
        </Badge>
      ) : null}
    </span>
  );
}

function AttributeField({
  def,
  value,
  disabled,
  readOnly,
  error,
  onChange,
}: {
  def: AttributeDef;
  value: FieldValue;
  disabled: boolean;
  readOnly: boolean;
  error: FieldError | undefined;
  onChange: (value: FieldValue) => void;
}) {
  const id = fieldId(def);
  const label = <LabelText def={def} empty={isUnfilled(def, value)} />;
  const helper = readOnly ? `${typeText(def)}. ${SPECS.readOnlyField}` : typeText(def);
  const message = error ? errorText(error) : undefined;

  if (def.type === "enum_multi") {
    return (
      <MultiField
        def={def}
        value={Array.isArray(value) ? value : []}
        label={label}
        helper={helper}
        error={message}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }
  if (def.type === "enum" || def.type === "boolean") {
    const options =
      def.type === "boolean"
        ? [
            { value: "true", label: SPECS.yes },
            { value: "false", label: SPECS.no },
          ]
        : [
            ...(def.options ?? []).map((o) => ({ value: o.value, label: o.label.en })),
            ...[...unlisted(def, value), ...storedWithoutList(def, value)].map((v) => ({
              value: v,
              label: SPECS.notInList(v),
            })),
          ];
    return (
      <Select
        id={id}
        label={label}
        helper={helper}
        error={message}
        disabled={disabled}
        placeholder={SPECS.choose}
        options={options}
        value={value === null ? "" : String(value)}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "" ? null : def.type === "boolean" ? v === "true" : v);
        }}
      />
    );
  }
  return (
    <Input
      id={id}
      label={label}
      helper={helper}
      error={message}
      disabled={disabled}
      inputMode={def.type === "number" ? "decimal" : undefined}
      suffix={def.type === "number" && def.unit ? def.unit : undefined}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Several from a list: a checkbox each, and any stored value that is not in the list. */
function MultiField({
  def,
  value,
  label,
  helper,
  error,
  disabled,
  onChange,
}: {
  def: AttributeDef;
  value: string[];
  label: ReactNode;
  helper: string;
  error: string | undefined;
  disabled: boolean;
  onChange: (value: FieldValue) => void;
}) {
  const id = fieldId(def);
  const choices = [
    ...(def.options ?? []).map((o) => ({ value: o.value, label: o.label.en })),
    ...[...unlisted(def, value), ...storedWithoutList(def, value)].map((v) => ({
      value: v,
      label: SPECS.notInList(v),
    })),
  ];
  return (
    <fieldset
      aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
      aria-invalid={error ? true : undefined}
      className="flex flex-col gap-1.5"
    >
      <legend className="text-body font-medium text-fg-primary">{label}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {choices.map((c, i) => (
          <Checkbox
            key={c.value}
            // The first box takes focus when the save finds an error here.
            id={i === 0 ? id : undefined}
            label={c.label}
            checked={value.includes(c.value)}
            disabled={disabled}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, c.value] : value.filter((v) => v !== c.value))
            }
          />
        ))}
      </div>
      <p id={`${id}-help`} className="text-caption text-fg-muted">
        {helper}
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

// --- Model, warranty and key specs ---

type DetailsText = "model_number" | "mpn" | "warranty";

/**
 * Model number, part number, warranty, key features, extra spec rows and the two switches (issue
 * 297 in the Medusa admin). Only what changed is sent; warranty and Featured need
 * `catalogue.edit`, the rest `catalogue.edit_content`, as the route table asks.
 */
export function DetailsCard() {
  const { product, rights, send } = useProduct();
  const [saved, setSaved] = useState<DetailsForm>(() => detailsFormFrom(product.metadata));
  const [form, setForm] = useState<DetailsForm>(saved);
  const [showErrors, setShowErrors] = useState(false);
  const lists = {
    features: useRef<HTMLDivElement>(null),
    key_specs: useRef<HTMLDivElement>(null),
  };
  const patch = detailsPatch(saved, form);
  const rowsError = specRowsError(form.key_specs);
  const errors = rowsError
    ? { ...detailsErrors(patch), key_specs: rowsError }
    : detailsErrors(patch);
  const mutation = useMutation({
    mutationFn: async () => {
      await send(detailsPath(product.id), patch!);
      setSaved(form);
    },
  });

  function set(next: Partial<DetailsForm>) {
    setForm((f) => ({ ...f, ...next }));
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  function onSave() {
    setShowErrors(true);
    const first = (["model_number", "mpn", "warranty", "features", "key_specs"] as const).find(
      (k) => errors[k],
    );
    if (first === "features" || first === "key_specs") {
      lists[first].current?.querySelector<HTMLInputElement>("input")?.focus();
    } else if (first) document.getElementById(`details-${first}`)?.focus();
    if (first) return;
    if (patch) mutation.mutate();
  }

  const error = (k: keyof DetailsForm) =>
    showErrors && errors[k] ? detailsErrorText(errors[k]) : undefined;
  const text = (k: DetailsText, label: string, extra: { helper?: string; edit?: boolean } = {}) => {
    const disabled = !(extra.edit ? rights.edit : rights.text);
    return (
      <div className="flex flex-col gap-1">
        <Input
          id={`details-${k}`}
          label={label}
          value={form[k]}
          disabled={disabled}
          inputMode={k === "warranty" ? "numeric" : undefined}
          placeholder={k === "warranty" ? "12" : undefined}
          helper={disabled && rights.text ? DETAILS.needsEdit : extra.helper}
          error={error(k)}
          onChange={(e) => set({ [k]: e.target.value })}
        />
        {k === "warranty" ? null : <SafetyNote text={form[k]} />}
      </div>
    );
  };

  return (
    <Card
      title={DETAILS.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      dirty={patch !== null}
      onSave={rights.text ? onSave : undefined}
    >
      <p className="text-body-sm text-fg-secondary">{DETAILS.help}</p>
      <div className="grid gap-4 md:grid-cols-2">
        {text("model_number", DETAILS.model)}
        {text("mpn", DETAILS.mpn)}
      </div>
      <p className="text-caption text-fg-muted">{DETAILS.modelHelp}</p>
      {text("warranty", DETAILS.warranty, { helper: DETAILS.warrantyHelp, edit: true })}
      <div ref={lists.features} className="flex flex-col gap-1">
        <ListEditor
          label={DETAILS.features}
          items={form.features.split("\n")}
          max={DETAILS_LIMITS.features}
          disabled={!rights.text}
          onChange={(items) => set({ features: items.join("\n") })}
        />
        <Note helper={DETAILS.featuresHelp(DETAILS_LIMITS.features)} error={error("features")} />
        <SafetyNote text={form.features} />
      </div>
      <div ref={lists.key_specs} className="flex flex-col gap-1">
        <SpecRows
          value={form.key_specs}
          disabled={!rights.text}
          onChange={(key_specs) => set({ key_specs })}
        />
        <Note helper={DETAILS.specsHelp} error={error("key_specs")} />
        <SafetyNote text={form.key_specs} />
      </div>
      <Switch
        label={DETAILS.needsPhoto}
        help={DETAILS.needsPhotoHelp}
        checked={form.needs_photo}
        disabled={!rights.text}
        onChange={(needs_photo) => set({ needs_photo })}
      />
      <Switch
        label={DETAILS.featured}
        help={rights.text && !rights.edit ? DETAILS.needsEdit : DETAILS.featuredHelp}
        checked={form.featured}
        disabled={!rights.edit}
        onChange={(featured) => set({ featured })}
      />
      {showErrors && Object.keys(errors).length ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {SPECS.errors.fix}
        </p>
      ) : null}
    </Card>
  );
}

function detailsErrorText(e: DetailsError): string {
  const T = DETAILS.errors;
  switch (e.kind) {
    case "too_long":
      return T.too_long(e.max);
    case "html":
      return T.html;
    case "warranty":
      return T.warranty(DETAILS_LIMITS.warranty);
    case "too_many":
      return T.too_many(e.max);
    case "line_too_long":
      return T.line_too_long(e.line, e.max);
    case "spec_name":
      return T.spec_name(e.name, DETAILS_LIMITS.specName);
    case "spec_value":
      return T.spec_value(e.name);
    case "mpn":
      return T.mpn;
    case "spec_no_name":
      return T.spec_no_name(e.value);
    case "spec_duplicate":
      return T.spec_duplicate(e.name);
    case "check":
      return T.check;
  }
}

/** The help under a list, and its error once Save found one. */
function Note({ helper, error }: { helper: string; error: string | undefined }) {
  return (
    <>
      <p className="text-caption text-fg-muted">{helper}</p>
      {error ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
    </>
  );
}

type Row = { name: string; value: string };

/** The form's spec lines as rows. */
const rowsOf = (text: string): Row[] => specLinesOf(text).map(splitSpecLine);

/** Rows back to the form's lines; a row left empty is dropped. */
const textOf = (rows: readonly Row[]) =>
  rows
    .filter((r) => r.name.trim() || r.value.trim())
    .map((r) => specLine(r.name, r.value))
    .join("\n");

/**
 * The extra spec rows as name / value pairs (B · Modern), stored as `{name: value}` as the Medusa
 * card writes them; the rows being typed stay here until they have text.
 */
function SpecRows({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  // Filled once: Load again draws the card anew.
  const [rows, setRows] = useState<Row[]>(() => rowsOf(value));
  const focusLast = useRef(false);
  const last = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusLast.current) return;
    focusLast.current = false;
    last.current?.focus();
  }, [rows.length]);
  function put(next: Row[]) {
    setRows(next);
    onChange(textOf(next));
  }

  const T = DETAILS.rows;
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1.5 text-body-sm font-semibold text-fg-secondary">
        {DETAILS.specs}
      </legend>
      {rows.length ? (
        <ul className="flex flex-col gap-2">
          {rows.map((row, i) => (
            <li key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-2">
              <input
                ref={i === rows.length - 1 ? last : undefined}
                aria-label={T.name(i + 1)}
                placeholder={T.namePlaceholder}
                value={row.name}
                disabled={disabled}
                onChange={(e) =>
                  put(rows.map((r, k) => (k === i ? { ...r, name: e.target.value } : r)))
                }
                className={`${boxClass(false)} py-2`}
              />
              <input
                aria-label={T.value(i + 1)}
                placeholder={T.valuePlaceholder}
                value={row.value}
                disabled={disabled}
                onChange={(e) =>
                  put(rows.map((r, k) => (k === i ? { ...r, value: e.target.value } : r)))
                }
                className={`${boxClass(false)} py-2`}
              />
              {disabled ? (
                <span />
              ) : (
                <button
                  type="button"
                  aria-label={T.remove(i + 1)}
                  onClick={() => put(rows.filter((_, k) => k !== i))}
                  className="inline-flex size-9 shrink-0 items-center justify-center self-center rounded-full text-fg-muted transition-colors hover:bg-status-danger-soft hover:text-status-danger-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <IconX size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body-sm text-fg-muted">{T.none}</p>
      )}
      {disabled ? null : (
        <button
          type="button"
          onClick={() => {
            focusLast.current = true;
            setRows([...rows, { name: "", value: "" }]);
          }}
          className="inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-body-sm font-semibold text-brand-primary-text transition-colors hover:bg-brand-primary-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <IconPlus size={16} />
          {T.add}
        </button>
      )}
    </fieldset>
  );
}

function Switch({
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const helpId = useId();
  return (
    <div className="flex flex-col gap-1">
      <Toggle
        label={label}
        checked={checked}
        disabled={disabled}
        aria-describedby={helpId}
        onChange={(e) => onChange(e.target.checked)}
      />
      <p id={helpId} className="text-caption text-fg-muted">
        {help}
      </p>
    </div>
  );
}

/**
 * The orange note under a text with safety words (issue 1881), from the one shared list. It never
 * blocks the save. Its place is always there, so a screen reader says it politely and once.
 */
function SafetyNote({ text }: { text: string }) {
  const settled = useDeferredValue(text);
  const words = safetyWords(settled);
  return (
    <p aria-live="polite" className="text-caption text-status-warning-text">
      {words.length ? DETAILS.safety(words) : ""}
    </p>
  );
}
