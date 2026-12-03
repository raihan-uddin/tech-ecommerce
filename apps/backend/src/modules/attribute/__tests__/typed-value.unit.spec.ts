import { toTypedValue, type AttributeDef } from "../typed-value";

const power: AttributeDef = {
  key: "power",
  type: "enum_multi",
  options: [{ value: "poe" }, { value: "12v" }, { value: "ac" }],
};

describe("toTypedValue", () => {
  it("stores each type in its own column", () => {
    expect(toTypedValue({ key: "signal", type: "enum" }, "ip").value_text).toBe("ip");
    expect(toTypedValue({ key: "channels", type: "number" }, 16).value_number).toBe(16);
    expect(toTypedValue({ key: "lens", type: "number" }, "2.8").value_number).toBe(2.8);
    expect(toTypedValue({ key: "audio", type: "boolean" }, false).value_bool).toBe(false);
    expect(toTypedValue({ key: "lens", type: "text" }, "2.8 mm").value_text).toBe("2.8 mm");
  });

  it("enum_multi keeps several allowed values, de-duplicated", () => {
    expect(toTypedValue(power, ["poe", "12v", "poe"])).toEqual({
      value_text: null,
      value_list: ["poe", "12v"],
      value_number: null,
      value_bool: null,
    });
    expect(toTypedValue(power, "ac").value_list).toEqual(["ac"]);
  });

  it("rejects values of the wrong type or outside the options", () => {
    expect(() => toTypedValue(power, ["poe", "solar"])).toThrow(/power.*not one of poe, 12v, ac/);
    expect(() => toTypedValue(power, [])).toThrow(/non-empty list/);
    expect(() => toTypedValue({ key: "channels", type: "number" }, "many")).toThrow(
      /must be a number/,
    );
    expect(() => toTypedValue({ key: "audio", type: "boolean" }, "yes")).toThrow(/true or false/);
    expect(() =>
      toTypedValue({ key: "signal", type: "enum", options: [{ value: "ip" }] }, "analog"),
    ).toThrow(/not one of ip/);
  });
});
