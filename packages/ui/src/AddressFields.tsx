"use client";

import { useEffect, useRef, useState } from "react";
import { AreaCombobox } from "./AreaCombobox.tsx";
import type { AreaChoice } from "./areaMatch.ts";
import { Input, Select, type SelectOption } from "./forms.tsx";
import { BD_DIVISIONS, districtsOf, type BdPlace } from "./data/bd-geo.ts";

export interface AddressValue {
  division?: string;
  district?: string;
  area?: string;
  line?: string;
}

export interface AddressFieldsProps {
  /** Language of the place names in the selects. */
  locale: "en" | "bn";
  labels: {
    division: string;
    district: string;
    area: string;
    line: string;
    /** First, empty option ("Select" / "নির্বাচন করুন"). */
    choose: string;
    /** Under the area while no district is chosen ("Choose a district first"). */
    areaHint?: string;
    /** Last item of the area list for text that names no area: "Use “{text}” as my area". */
    areaUse: (typed: string) => string;
    /** Announced while the area list is open: "{count} areas found". */
    areaResults: (count: number) => string;
    /** Name of the area's clear button. */
    areaClear: string;
  };
  /** Field name prefix: names become `${name}.division` etc. */
  name?: string;
  defaultValue?: AddressValue;
  /**
   * Upazila / thana options for the chosen district: `value` is stored, `label` shown, and
   * `alt` (the other language's name) also matched. Without options the area is free text.
   */
  areas?: (districtId: string) => readonly AreaChoice[] | undefined;
  /** Placeholder for the address line, e.g. "House 12, Road 4, Section 10". */
  linePlaceholder?: string;
  errors?: Partial<Record<keyof AddressValue, string>>;
  required?: boolean;
  /** 34 px fields on tablets (see `tabletDense` on Input). */
  tabletDense?: boolean;
  onChange?: (value: AddressValue) => void;
}

const toOptions = (list: readonly BdPlace[], locale: "en" | "bn"): SelectOption[] =>
  list.map((p) => ({ value: p.id, label: p[locale] }));

/**
 * BD address cascade (checkout T-07, issue 206): Division → District →
 * Upazila/Thana → full address. Changing the division clears the district and
 * area. Plain form fields, so it works with server actions. Client component.
 */
export function AddressFields({
  locale,
  labels,
  name = "address",
  defaultValue = {},
  areas,
  linePlaceholder,
  errors = {},
  required = true,
  tabletDense = false,
  onChange,
}: AddressFieldsProps) {
  const [v, setV] = useState<AddressValue>(defaultValue);
  const rootRef = useRef<HTMLDivElement>(null);
  // A choice made before hydration is only in the DOM. React leaves that value
  // in place and does not copy it into state, so District stays disabled until
  // the division is picked again (issue 1044). Read the fields once, after
  // commit. A layout effect would re-render from a parent setState before this
  // read. Later edits go through onChange, so the effect does not re-run.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const read = (field: string) =>
      root.querySelector<HTMLInputElement | HTMLSelectElement>(
        `[name="${CSS.escape(`${name}.${field}`)}"]`,
      )?.value ?? "";
    const divisionRaw = read("division");
    const division = BD_DIVISIONS.some((d) => d.id === divisionRaw) ? divisionRaw : "";
    const districtRaw = read("district");
    const district = districtsOf(division).some((d) => d.id === districtRaw) ? districtRaw : "";
    const areaRaw = read("area");
    const sameDistrict = district === (defaultValue.district ?? "");
    // An area that is not on the district's list stays as typed (shown as free text).
    const area = !district || !sameDistrict ? "" : areaRaw;
    const line = read("line");
    const next = { division, district, area, line };
    const prev = {
      division: defaultValue.division ?? "",
      district: defaultValue.district ?? "",
      area: defaultValue.area ?? "",
      line: defaultValue.line ?? "",
    };
    if (
      next.division === prev.division &&
      next.district === prev.district &&
      next.area === prev.area &&
      next.line === prev.line
    ) {
      return;
    }
    setV(next);
    onChange?.(next);
    // First render only. `onChange` is a new function on many parents, and a
    // later run would adopt the same DOM value again.
  }, []);
  const update = (patch: AddressValue) => {
    const next = { ...v, ...patch };
    setV(next);
    onChange?.(next);
  };
  return (
    <div ref={rootRef} className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <Select
        label={labels.division}
        name={`${name}.division`}
        autoComplete="address-level1"
        required={required}
        tabletDense={tabletDense}
        placeholder={labels.choose}
        options={toOptions(BD_DIVISIONS, locale)}
        value={v.division ?? ""}
        onChange={(e) => update({ division: e.target.value, district: "", area: "" })}
        error={errors.division}
      />
      <Select
        label={labels.district}
        name={`${name}.district`}
        autoComplete="address-level2"
        required={required}
        tabletDense={tabletDense}
        placeholder={labels.choose}
        options={toOptions(districtsOf(v.division ?? ""), locale)}
        value={v.district ?? ""}
        disabled={!v.division}
        onChange={(e) => update({ district: e.target.value, area: "" })}
        error={errors.district}
      />
      <AreaCombobox
        label={labels.area}
        name={`${name}.area`}
        required={required}
        tabletDense={tabletDense}
        options={v.district ? areas?.(v.district) : undefined}
        value={v.area ?? ""}
        disabled={!v.district}
        helper={v.district ? undefined : labels.areaHint}
        onChange={(area) => update({ area })}
        error={errors.area}
        labels={{ use: labels.areaUse, results: labels.areaResults, clear: labels.areaClear }}
      />
      <Input
        className="md:col-span-3"
        label={labels.line}
        name={`${name}.line`}
        maxLength={200}
        required={required}
        tabletDense={tabletDense}
        autoComplete="street-address"
        placeholder={linePlaceholder}
        value={v.line ?? ""}
        onChange={(e) => update({ line: e.target.value })}
        error={errors.line}
      />
    </div>
  );
}
