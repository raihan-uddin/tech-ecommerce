import { describe, expect, it } from "vitest";
import { displayName } from "../src/text.ts";

const uniview = { name: "Uniview", aliases: ["UNIVIEW", "UNV", "UNIVEIW", "UNIVEW"] };
const dahua = { name: "Dahua", aliases: ["DAHUA", "DH"] };
const dlink = { name: "D-Link", aliases: ["D-LINK", "DLINK"] };

describe("displayName (issue 765)", () => {
  it("brand first and canonical; model codes untouched", () => {
    expect(displayName("UNV IPC2122LB-ASF40-EZG", uniview)).toBe("Uniview IPC2122LB-ASF40-EZG");
    expect(displayName("IPC2314LB-AF40-DL-A1 UNIVIEW IP CAMERA", uniview)).toBe(
      "Uniview IPC2314LB-AF40-DL-A1 IP Camera",
    );
  });

  it("ALL CAPS becomes display case; acronyms and sizes stay", () => {
    expect(
      displayName("DAHUA HAC-HDW1200TLP-A 2MP HDCVI IR EYEBALL CAMERA WITH AUDIO", dahua),
    ).toBe("Dahua HAC-HDW1200TLP-A 2MP HDCVI IR Eyeball Camera with Audio");
    expect(displayName("D-LINK DIR-615 WIRELESS N300 ROUTER", dlink)).toBe(
      "D-Link DIR-615 Wireless N300 Router",
    );
    expect(displayName("UNV 4 CH POE NVR201-04LP", uniview)).toBe("Uniview 4 CH PoE NVR201-04LP");
    expect(displayName("DH-HAC-HDW1209TLQP-LED 2M FULL-COLOR HDCVI DOME CAMERA", dahua)).toBe(
      "Dahua DH-HAC-HDW1209TLQP-LED 2M Full-Color HDCVI Dome Camera",
    );
  });

  it("a model-code prefix is not the brand; a brand glued to the code is split off", () => {
    expect(displayName("DH-HAC-HDW1200RP", dahua)).toBe("Dahua DH-HAC-HDW1200RP");
    expect(displayName("DAHUA-HAC-T1A21P 2MP HDCVI IR EYEBALL CAMERA", dahua)).toBe(
      "Dahua HAC-T1A21P 2MP HDCVI IR Eyeball Camera",
    );
    expect(displayName("DH-HAC-T2A21P DAHUA 2MP HD IR DOME CAMERA", dahua)).toBe(
      "Dahua DH-HAC-T2A21P 2MP HD IR Dome Camera",
    );
  });

  it("mixed-case names keep their case; only the brand moves", () => {
    expect(
      displayName("Uniview IPC2122LB-SF40-A 2MP Fixed IR Mini Bullet IP Camera", uniview),
    ).toBe("Uniview IPC2122LB-SF40-A 2MP Fixed IR Mini Bullet IP Camera");
  });

  it("brands written over several words are recognised once", () => {
    const tplink = { name: "TP-Link", aliases: ["TP-LINK", "TP LINK", "TPLINK"] };
    const fd = { name: "F&D", aliases: ["F&D", "F & D"] };
    const kstar = { name: "K-Star", aliases: ["KSTAR", "K-STAR", "K STAR"] };
    expect(displayName("TP LINK 8 PORT SWITCH", tplink)).toBe("TP-Link 8 Port Switch");
    expect(displayName("F & D 2.1 MULTIMEDIA SPEAKER F201X", fd)).toBe(
      "F&D 2.1 Multimedia Speaker F201X",
    );
    expect(displayName("1000VA UPS K STAR", kstar)).toBe("K-Star 1000VA UPS");
  });

  it("units, counted words and product-line names", () => {
    const tenda = { name: "Tenda", aliases: ["TENDA"] };
    const netgear = { name: "Netgear", aliases: ["NETGEAR"] };
    const hik = { name: "Hikvision", aliases: ["HIKVISION", "HIK"] };
    expect(displayName("TENDA F3 300MBPS 3 ANTENNAS ROUTER", tenda)).toBe(
      "Tenda F3 300Mbps 3 Antennas Router",
    );
    expect(displayName("NETGEAR GS324P 24-PORT GIGABIT POE UNMANAGED SWITCH", netgear)).toBe(
      "Netgear GS324P 24-Port Gigabit PoE Unmanaged Switch",
    );
    expect(displayName("HIKVISION DS-2CD1347G2-LIU 4 MP COLORVU FIXED TURRET CAMERA", hik)).toBe(
      "Hikvision DS-2CD1347G2-LIU 4 MP ColorVu Fixed Turret Camera",
    );
    expect(displayName("DVR DAHUA DH-XVR 1B16-I", dahua)).toBe("Dahua DVR DH-XVR 1B16-I");
    const wd = { name: "Western Digital", aliases: ["WD", "WESTERN DIGITAL"] };
    expect(displayName("6 TB HARD DISK WD", wd)).toBe("Western Digital 6 TB Hard Disk");
    expect(displayName("HIKVISION 4PORT POE DS-3E0106MP-E/M", hik)).toBe(
      "Hikvision 4-Port PoE DS-3E0106MP-E/M",
    );
  });

  it("words joined by a slash are each title-cased; CC stays", () => {
    const jov = { name: "Jovision", aliases: ["JOVISION"] };
    expect(displayName("JVS-H930E JOVISION 3MP WI-FI TWO-WAY TALK PAN/TILT IP CAMERA", jov)).toBe(
      "Jovision JVS-H930E 3MP Wi-Fi Two-Way Talk Pan/Tilt IP Camera",
    );
    expect(displayName("JOVISION DS-2CE56D0T-IRP/ECO DOME CC CAMERA", jov)).toBe(
      "Jovision DS-2CE56D0T-IRP/ECO Dome CC Camera",
    );
  });

  it("no brand or Generic: only the case changes, the first word is capitalised", () => {
    expect(displayName("CAT 6 CABLE WITH RJ45", null)).toBe("Cat 6 Cable with RJ45");
    expect(displayName("WIFI ROUTER", { name: "Generic", aliases: [] })).toBe("Wi-Fi Router");
  });

  it("fixes proven ERP typos as whole words, in the case written (issue 765)", () => {
    const dtech = { name: "D-Tech", aliases: ["DTECH"] };
    expect(displayName("DTECH HDMI SPLITER 4K*2K 2 PORT DT-7142", dtech)).toBe(
      "D-Tech HDMI Splitter 4K*2K 2 Port DT-7142",
    );
    expect(displayName("UNV 24 INCHI MONITOR", uniview)).toBe("Uniview 24 Inch Monitor");
    expect(displayName("Pentanik 24 Inchi Basic TV", null)).toBe("Pentanik 24 Inch Basic TV");
    expect(displayName("SANDISK 128 GB MEMORY CADR", null)).toBe("Sandisk 128 GB Memory Card");
    expect(displayName("DTECH HDMI CABEL 30M", dtech)).toBe("D-Tech HDMI Cable 30M");
    // a model code that merely contains a typo word is left alone
    expect(displayName("DH-CABEL1 CAMERA", null)).toBe("DH-CABEL1 Camera");
  });
});
