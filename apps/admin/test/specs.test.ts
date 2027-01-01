import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allowedRoute } from "../src/lib/admin-api.ts";
import {
  attributesBody,
  DOOR_KEYS,
  detailsErrors,
  detailsFormFrom,
  detailsPatch,
  fieldError,
  fieldsOf,
  isEmptyField,
  isUnfilled,
  mayEditDoorFields,
  refusedAttribute,
  safetyWords,
  specLine,
  specRowsError,
  specsOf,
  storedWithoutList,
  type AttributeDef,
  type Attributes,
} from "../src/lib/specs.ts";

const def = (key: string, type: AttributeDef["type"], extra: Partial<AttributeDef> = {}) =>
  ({
    id: `attr_${key}`,
    key,
    label: { en: key },
    type,
    unit: null,
    options: null,
    ...extra,
  }) satisfies AttributeDef;

const opts = (...values: string[]) => values.map((value) => ({ value, label: { en: value } }));
const ID = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";

describe("allow-list", () => {
  it("passes the specifications routes of a product id", () => {
    expect(allowedRoute("GET", `/admin/products/${ID}/attributes`)).not.toBeNull();
    expect(allowedRoute("POST", `/admin/products/${ID}/attributes`)).not.toBeNull();
    expect(allowedRoute("POST", `/admin/products/${ID}/details`)).not.toBeNull();
    expect(allowedRoute("GET", `/admin/products/${ID}/details`)).toBeNull();
    expect(allowedRoute("GET", "/admin/products/prod_1/attributes")).toBeNull();
  });
});

describe("attribute values", () => {
  const defs = [
    def("resolution", "enum", { options: opts("2MP", "4MP") }),
    def("poe_ports", "number"),
    def("audio", "boolean"),
    def("features", "enum_multi", { options: opts("ir", "mic") }),
    def("door_part", "enum", { options: opts("lock") }),
  ];
  const data: Attributes = {
    attributes: defs,
    door_attributes: [],
    read_only: [],
    values: [
      { attribute_id: "attr_resolution", value_text: "4MP" },
      { attribute_id: "attr_poe_ports", value_number: 8 },
      { attribute_id: "attr_audio", value_bool: false },
      { attribute_id: "attr_door_part", value_text: "lock" },
    ],
  };

  it("reads each type, and an empty list for a multi-select without a value", () => {
    expect(fieldsOf(data)).toEqual({
      attr_resolution: "4MP",
      attr_poe_ports: "8",
      attr_audio: false,
      attr_features: [],
      attr_door_part: "lock",
    });
  });

  it("sends every value typed, the door field unchanged, and leaves out the empty ones", () => {
    const fields = { ...fieldsOf(data), attr_poe_ports: " 16 ", attr_resolution: null };
    expect(attributesBody(defs, fields)).toEqual({
      values: [
        { attribute_id: "attr_poe_ports", value: 16 },
        { attribute_id: "attr_audio", value: false },
        { attribute_id: "attr_door_part", value: "lock" },
      ],
    });
  });

  it("sends back the version read, so values changed meanwhile are not written over", () => {
    expect(attributesBody(defs, {}, "v1")).toEqual({
      values: [],
      expected_version: "v1",
    });
  });

  it("marks empty values, but not a No", () => {
    expect(isEmptyField(null)).toBe(true);
    expect(isEmptyField("  ")).toBe(true);
    expect(isEmptyField([])).toBe(true);
    expect(isEmptyField(false)).toBe(false);
  });

  it("refuses what toTypedValue refuses: not a number, the builder rules, unknown list values", () => {
    expect(fieldError(def("poe_ports", "number"), "8 ports")).toEqual({ kind: "number" });
    expect(fieldError(def("poe_ports", "number"), "")).toBeNull();
    expect(fieldError(def("uplink_ports", "number"), "9")).toEqual({
      kind: "rule",
      hint: "a whole number from 0 to 8",
    });
    expect(fieldError(def("uplink_ports", "number"), "2")).toBeNull();
    expect(fieldError(def("uplink_speed_mbps", "number"), "500")?.kind).toBe("rule");
    expect(fieldError(defs[0]!, "8MP")).toEqual({ kind: "not_in_list", values: ["8MP"] });
    expect(fieldError(defs[3]!, ["ir", "zoom"])).toEqual({
      kind: "not_in_list",
      values: ["zoom"],
    });
    // A list attribute without options takes any text.
    expect(fieldError(def("colour", "enum"), "grey")).toBeNull();
  });

  it("finds the field a 400 is about from the API's message", () => {
    expect(
      refusedAttribute('Attribute "resolution" (enum): "8MP" is not one of 2MP, 4MP', defs),
    ).toBe("attr_resolution");
    expect(refusedAttribute("poe_ports must be a whole number; got 9", defs)).toBe(
      "attr_poe_ports",
    );
    expect(refusedAttribute("Unknown attribute: x", defs)).toBeNull();
    expect(refusedAttribute(null, defs)).toBeNull();
  });

  it("offers the door fields link only to a role the API lets fill them in", () => {
    const door = def("door_part", "enum");
    const plain = {
      attributes: [defs[0]!],
      door_attributes: [],
      door_product: true,
      read_only: [],
      values: [],
    };
    expect(mayEditDoorFields(plain)).toBe(false);
    // Not a door product (issue 2400): nothing about door fields, though the API offers them.
    expect(mayEditDoorFields({ ...plain, door_product: false, door_attributes: [door] })).toBe(
      false,
    );
    expect(mayEditDoorFields({ ...plain, door_product: undefined, attributes: [door] })).toBe(
      false,
    );
    expect(mayEditDoorFields({ ...plain, door_attributes: [door] })).toBe(true);
    expect(mayEditDoorFields({ ...plain, attributes: [door] })).toBe(true);
    expect(mayEditDoorFields({ ...plain, attributes: [door], read_only: [door.id] })).toBe(false);
  });

  it("knows the same door fields as the backend", () => {
    const rules = readFileSync(
      join(import.meta.dirname, "../../backend/src/lib/builder/attribute-rules.ts"),
      "utf8",
    );
    const list = /DOOR_ATTRIBUTES = \[([^\]]+)\]/.exec(rules)?.[1] ?? "";
    expect([...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1])).toEqual([...DOOR_KEYS]);
  });
});

describe("model, warranty and key specs", () => {
  const saved = detailsFormFrom({
    model_number: "DH-1",
    warranty: 12,
    features: ["Night vision", 3],
    key_specs: { Resolution: "4MP", Lens: 2.8, bad: { x: 1 } },
    featured: true,
  });

  it("reads the metadata as the Medusa card does", () => {
    expect(saved).toEqual({
      model_number: "DH-1",
      mpn: "",
      warranty: "12",
      features: "Night vision",
      key_specs: "Resolution\t4MP\nLens\t2.8",
      needs_photo: false,
      featured: true,
    });
  });

  it("sends only what changed, so a text change carries no warranty", () => {
    expect(detailsPatch(saved, saved)).toBeNull();
    expect(detailsPatch(saved, { ...saved, model_number: " DH-2 " })).toEqual({
      model_number: "DH-2",
    });
    expect(detailsPatch(saved, { ...saved, warranty: "24" })).toEqual({ warranty: 24 });
    expect(detailsPatch(saved, { ...saved, warranty: "" })).toEqual({ warranty: "" });
    expect(detailsPatch(saved, { ...saved, key_specs: "Resolution\t4MP\nLens\t2.8\n\n" })).toBe(
      null,
    );
  });

  it("reads the form's name and value rows", () => {
    expect(specsOf("Resolution\t4MP\n IR range \t 30 m\nNo value")).toEqual({
      Resolution: "4MP",
      "IR range": "30 m",
      "No value": "",
    });
  });

  it("refuses with the server's schema: whole months, 10 features, rows", () => {
    const errors = (form: Partial<typeof saved>) =>
      detailsErrors(detailsPatch(saved, { ...saved, ...form }));
    expect(errors({ warranty: "1.5" }).warranty).toEqual({ kind: "warranty" });
    expect(errors({ warranty: "200" }).warranty).toEqual({ kind: "warranty" });
    expect(errors({ warranty: "24" })).toEqual({});
    const eleven = Array.from({ length: 11 }, (_, i) => `Feature ${i}`).join("\n");
    expect(errors({ features: eleven }).features).toEqual({ kind: "too_many", max: 10 });
    expect(errors({ key_specs: "No colon" }).key_specs).toEqual({
      kind: "spec_value",
      name: "No colon",
    });
    expect(errors({ key_specs: `${"x".repeat(61)}\t1` }).key_specs?.kind).toBe("spec_name");
    expect(errors({ model_number: "x".repeat(121) }).model_number).toEqual({
      kind: "too_long",
      max: 120,
    });
    expect(errors({ mpn: "<b>X</b>" }).mpn).toEqual({ kind: "html" });
    // Issue 2386: the feeds' MPN rule (at most 70 characters, a letter or digit first).
    expect(errors({ mpn: "x".repeat(71) }).mpn).toEqual({ kind: "too_long", max: 70 });
    expect(errors({ mpn: "-DH-IPC" }).mpn).toEqual({ kind: "mpn" });
    expect(errors({ mpn: "DH-IPC#2" }).mpn).toEqual({ kind: "mpn" });
    expect(errors({ mpn: "DH-IPC-HFW1230S/0280B" })).toEqual({});
    expect(errors({ mpn: "DS-2CD1023G2-LIU(F)" })).toEqual({});
  });
});

describe("safety words", () => {
  it("uses the shared list, and links are not text", () => {
    expect(safetyWords("Works with fire doors")).not.toEqual([]);
    expect(safetyWords("Fail-safe lock")).not.toEqual([]);
    expect(safetyWords("Fire-resistant cable")).toEqual([]);
    expect(safetyWords("Spec sheet: https://example.com/fire-door.pdf")).toEqual([]);
  });
});

describe("a list attribute without options (issue 2400)", () => {
  const ip = def("ip_rating", "enum", { options: [] });
  it("shows the stored value, keeps it on save and does not count it as filled", () => {
    expect(storedWithoutList(ip, "IP67")).toEqual(["IP67"]);
    expect(isUnfilled(ip, "IP67")).toBe(true);
    expect(fieldError(ip, "IP67")).toBeNull();
    expect(attributesBody([ip], { [ip.id]: "IP67" }).values).toEqual([
      { attribute_id: ip.id, value: "IP67" },
    ]);
  });
  it("leaves a list with options alone", () => {
    const res = def("resolution", "enum", { options: [{ value: "4mp", label: { en: "4MP" } }] });
    expect(storedWithoutList(res, "4mp")).toEqual([]);
    expect(isUnfilled(res, "4mp")).toBe(false);
  });
});

describe("spec rows with a colon in the name (review of PR 2409)", () => {
  it("keeps the name and value apart", () => {
    const form = detailsFormFrom({ key_specs: { "Ratio 16:9": "Yes", Time: "10:30" } });
    expect(specsOf(form.key_specs)).toEqual({ "Ratio 16:9": "Yes", Time: "10:30" });
    expect(specsOf(specLine("Ratio 16:9", "Yes"))).toEqual({ "Ratio 16:9": "Yes" });
  });
  it("the shop's schema then refuses the name as typed, instead of storing a split", () => {
    const saved = detailsFormFrom({});
    const form = { ...saved, key_specs: specLine("Ratio 16:9", "Yes") };
    expect(detailsErrors(detailsPatch(saved, form)).key_specs).toEqual({
      kind: "spec_name",
      name: "Ratio 16:9",
    });
  });
  it("a pasted tab is a space, not a separator", () => {
    expect(specsOf(specLine("A\tB", "C"))).toEqual({ "A B": "C" });
  });
});

describe("spec rows the object cannot show (review of PR 2409)", () => {
  it("a row with only a value is named by its value, not taken as the name", () => {
    expect(specRowsError(specLine("", "4MP"))).toEqual({ kind: "spec_no_name", value: "4MP" });
  });
  it("two rows with the same name are refused, not merged", () => {
    const text = [specLine("Lens", "2.8"), specLine("lens", "4")].join("\n");
    expect(specRowsError(text)).toEqual({ kind: "spec_duplicate", name: "lens" });
    expect(specRowsError([specLine("Lens", "2.8"), specLine("IR", "30")].join("\n"))).toBeNull();
  });
});
