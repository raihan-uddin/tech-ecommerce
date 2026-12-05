"use client";

import { useState } from "react";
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
  };
  /** Field name prefix: names become `${name}.division` etc. */
  name?: string;
  defaultValue?: AddressValue;
  /**
   * Upazila / thana options for the chosen district (from the backend
   * dataset). Without options the area is a free-text field.
   */
  areas?: (districtId: string) => readonly SelectOption[] | undefined;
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
  const update = (patch: AddressValue) => {
    const next = { ...v, ...patch };
    setV(next);
    onChange?.(next);
  };
  const areaOptions = v.district ? areas?.(v.district) : undefined;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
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
      {areaOptions && areaOptions.length ? (
        <Select
          label={labels.area}
          name={`${name}.area`}
          autoComplete="address-level3"
          required={required}
          tabletDense={tabletDense}
          placeholder={labels.choose}
          options={areaOptions}
          value={v.area ?? ""}
          onChange={(e) => update({ area: e.target.value })}
          error={errors.area}
        />
      ) : (
        <Input
          label={labels.area}
          name={`${name}.area`}
          autoComplete="address-level3"
          required={required}
          tabletDense={tabletDense}
          value={v.area ?? ""}
          disabled={!v.district}
          onChange={(e) => update({ area: e.target.value })}
          error={errors.area}
        />
      )}
      <Input
        className="md:col-span-3"
        label={labels.line}
        name={`${name}.line`}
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
