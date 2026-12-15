"use client";

import { useEffect, useRef, useState } from "react";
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
    /** Last option of the area select; switches it to free text ("My area isn't listed"). */
    areaNotListed?: string;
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

/** The value of the "My area isn't listed" option. */
const NOT_LISTED = "__not-listed";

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
  // Free text instead of the area list: chosen with "My area isn't listed", or a saved area
  // that is not on the list. A new district goes back to the list.
  const [typedArea, setTypedArea] = useState(() => {
    const listed = defaultValue.district ? areas?.(defaultValue.district) : undefined;
    return !!(
      defaultValue.area &&
      listed?.length &&
      !listed.some((o) => o.value === defaultValue.area)
    );
  });
  const [focusArea, setFocusArea] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusArea) return;
    setFocusArea(false);
    rootRef.current
      ?.querySelector<HTMLInputElement>(`[name="${CSS.escape(`${name}.area`)}"]`)
      ?.focus();
  }, [focusArea, name]);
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
    const listed = district && sameDistrict ? areas?.(district) : undefined;
    const area =
      !district || !sameDistrict
        ? ""
        : listed && listed.length && !typedArea
          ? listed.some((o) => o.value === areaRaw)
            ? areaRaw
            : ""
          : areaRaw;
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
  const areaOptions = v.district && !typedArea ? areas?.(v.district) : undefined;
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
        onChange={(e) => {
          setTypedArea(false);
          update({ division: e.target.value, district: "", area: "" });
        }}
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
        onChange={(e) => {
          setTypedArea(false);
          update({ district: e.target.value, area: "" });
        }}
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
          options={
            labels.areaNotListed
              ? [...areaOptions, { value: NOT_LISTED, label: labels.areaNotListed }]
              : areaOptions
          }
          value={v.area ?? ""}
          onChange={(e) => {
            if (e.target.value !== NOT_LISTED) return update({ area: e.target.value });
            setTypedArea(true);
            setFocusArea(true);
            update({ area: "" });
          }}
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
          helper={v.district ? undefined : labels.areaHint}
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
