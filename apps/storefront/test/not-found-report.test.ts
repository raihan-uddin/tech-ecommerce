import { describe, expect, it } from "vitest";
import { notFoundReport } from "../src/lib/not-found-report.ts";

describe("notFoundReport (issue 517)", () => {
  it("sends the path and the referrer's origin only", () => {
    expect(
      notFoundReport("/old-cameras", "https://www.google.com/search?q=my+name&token=abc"),
    ).toEqual({
      path: "/old-cameras",
      referrer: "https://www.google.com",
    });
    expect(notFoundReport("/bn/old", "http://l.facebook.com/l.php?u=x#frag")).toEqual({
      path: "/bn/old",
      referrer: "http://l.facebook.com",
    });
  });

  it("leaves the referrer out when there is none or it is not a web address", () => {
    for (const ref of ["", "not a url", "android-app://com.google.android.gm", "javascript:1"]) {
      expect(notFoundReport("/x", ref)).toEqual({ path: "/x" });
    }
  });

  it("sends nothing for a value that is not a site path or is the shop's own machinery", () => {
    for (const path of [
      "x",
      "//evil.example.test",
      "/api/revalidate",
      "/_next/x",
      `/${"a".repeat(600)}`,
    ]) {
      expect(notFoundReport(path, "")).toBeNull();
    }
  });
});
