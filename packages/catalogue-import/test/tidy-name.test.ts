import { describe, expect, it } from "vitest";
import { tidyName } from "../src/text.ts";

const uniview = { name: "Uniview", aliases: ["UNIVIEW", "UNV"] };
const dahua = { name: "Dahua", aliases: ["DAHUA", "DH"] };
const giga = { name: "Giga Link", aliases: ["GIGA LINK", "GIGALINK"] };
const netgear = { name: "Netgear", aliases: ["NETGEAR"] };
const wd = { name: "Western Digital", aliases: ["WD"] };

describe("tidyName (issue 765)", () => {
  it("writes the leading brand the canonical way, never touching a model code", () => {
    expect(tidyName("Gigalink RR-GM42D 4-Port PoE Switch", giga)).toBe(
      "Giga Link RR-GM42D 4-Port PoE Switch",
    );
    expect(tidyName("NETGEAR GS324 Switch", netgear)).toBe("Netgear GS324 Switch");
    expect(tidyName("UNV IPC2122LB-ASF40-EZG", uniview)).toBe("Uniview IPC2122LB-ASF40-EZG");
    expect(tidyName("WD Purple 6TB Drive (WD64PURZ)", wd)).toBe(
      "Western Digital Purple 6 TB Drive (WD64PURZ)",
    );
    expect(tidyName("Dahua DH-HAC-B1A21P 2MP Camera", dahua)).toBe(
      "Dahua DH-HAC-B1A21P 2MP Camera",
    );
    expect(tidyName("DH-HAC-B1A21P Camera", dahua)).toBe("DH-HAC-B1A21P Camera");
    expect(tidyName("Anything Camera", null)).toBe("Anything Camera");
  });

  it("reads lengths as 'N m' on cable-like names, and any 'N Meter'", () => {
    expect(tidyName("HDMI Cable 5M", null)).toBe("HDMI Cable 5 m");
    expect(tidyName("HDMI Cable 3 M Black", null)).toBe("HDMI Cable 3 m Black");
    expect(tidyName("D-Tech 10M HDMI Cable", null)).toBe("D-Tech 10 m HDMI Cable");
    expect(tidyName("HDMI Extender 50 Meter", null)).toBe("HDMI Extender 50 m");
    expect(tidyName("Patch Cord 1.5 Meters", null)).toBe("Patch Cord 1.5 m");
    expect(tidyName("Xtech Cat 6 Cable 305 M (Black)", null)).toBe(
      "Xtech Cat 6 Cable 305 m (Black)",
    );
    expect(tidyName("Camera 40M IR", null)).toBe("Camera 40 m IR");
    // 2M on a camera is megapixels: only a cable-like name reads M as metres
    expect(tidyName("Hikvision DS-2CE16 2M Bullet Camera", null)).toBe(
      "Hikvision DS-2CE16 2M Bullet Camera",
    );
    // a code with the length inside keeps its characters
    expect(tidyName("HDMI Cable DT-5M-100 10M", null)).toBe("HDMI Cable DT-5M-100 10 m");
  });

  it("megapixels, storage, inches, Cat and two compound words", () => {
    expect(tidyName("Camera 4 MP WDR", null)).toBe("Camera 4MP WDR");
    expect(tidyName("Imou 128GB Card", null)).toBe("Imou 128 GB Card");
    expect(tidyName("Toshiba 8TB Hard Drive", null)).toBe("Toshiba 8 TB Hard Drive");
    expect(tidyName("Monitor 22 inch", null)).toBe("Monitor 22-inch");
    expect(tidyName("Uniview MW3222-XS 22INCH Monitor", null)).toBe(
      "Uniview MW3222-XS 22-inch Monitor",
    );
    expect(tidyName("1/2 inch PVC Pipe", null)).toBe("1/2 inch PVC Pipe");
    expect(tidyName("UTP CAT6 and CAT-6 and Cat 5e cable", null)).toBe(
      "UTP Cat 6 and Cat 6 and Cat 5e cable",
    );
    expect(tidyName("Camera DS-CAT6-1 Full-color HD analog", null)).toBe(
      "Camera DS-CAT6-1 Full-Color HD Analog",
    );
    // a model code ending in GB is never split
    expect(tidyName("Dahua DH-SD5A432GB-HNR PTZ", null)).toBe("Dahua DH-SD5A432GB-HNR PTZ");
  });

  it("fixes proven typos in the case written, and is idempotent", () => {
    expect(tidyName("IKE 8 Port PABX Machin", null)).toBe("IKE 8 Port PABX Machine");
    expect(tidyName("EZVIZ 8 CH Wereless NVR", null)).toBe("EZVIZ 8 CH Wireless NVR");
    expect(tidyName("TVT 2MP Dome Camer", null)).toBe("TVT 2MP Dome Camera");
    const once = tidyName("NETGEAR GS324 Cable 5M Full-color", netgear);
    expect(tidyName(once, netgear)).toBe(once);
  });
});
