import type { OrderEmailData } from "../email/templates";
import { varsForOrder } from "../notifications/vars";
import { courierHosts, isCourierLink, parcelTextProblem } from "../parcel-links";
import {
  COURIER_NAME_ADDRESS,
  PARCEL_LINK_REFUSED,
  PARCEL_NUMBER_ADDRESS,
} from "../parcel-link-text";

const TEMPLATES = {
  pathao: "https://Track.example.test/p?id={tracking_number}",
  redx: "https://redx.test/{tracking_number}",
};
const HOSTS = courierHosts(TEMPLATES);

describe("what staff type for one parcel", () => {
  it("knows the couriers' websites", () => {
    expect(isCourierLink("https://a.test/1", ["www.a.test"])).toBe(true);
    expect(HOSTS).toEqual(["track.example.test", "redx.test"]);
    expect(courierHosts({})).toEqual([]);
  });

  it.each([
    "https://track.example.test",
    "https://TRACK.example.test/p?id=1#a",
    "https://redx.test/1",
    "https://www.redx.test/1",
  ])("takes %s", (link) => expect(isCourierLink(link, HOSTS)).toBe(true));

  it.each([
    "http://redx.test/1",
    "https://example.test/1",
    "https://go.redx.test/1",
    "https://www.go.redx.test/1",
    "https://www.www.redx.test/1",
    "https://myredx.test/1",
    "https://redx.test.other.test/1",
    "https://redx.test@other.test/1",
    "https://user:pass@redx.test/1",
    "https://redx.test:8443/1",
    "https://redx.test\\@other.test/1",
    "https://redx.test/a\\b",
    "https://redx.test/a b",
    "https://redx.test.",
    "https:redx.test/1",
    "//redx.test/1",
    "redx.test/1",
    "javascript:alert(1)//https://redx.test/",
  ])("refuses %s", (link) => expect(isCourierLink(link, HOSTS)).toBe(false));

  const container = (saved: string[] = []) =>
    ({
      hasRegistration: () => true,
      resolve: (key: string) =>
        key === "shop_settings"
          ? { getSetting: async () => ({ tracking_url_templates: TEMPLATES }) }
          : {
              listFulfillments: async () => [
                { labels: saved.map((tracking_url) => ({ tracking_url })) },
              ],
            },
    }) as never;
  const label = (tracking_url = "", label_url = "", tracking_number = "PA-1234") => ({
    tracking_number,
    tracking_url,
    label_url,
  });
  const problem = (labels: object[], more: object = {}, saved?: string[]) =>
    parcelTextProblem(container(saved), labels, more);

  it("refuses another website in the link, the number or the courier's name", async () => {
    expect(await problem([label()])).toBeNull();
    expect(await problem([label("#", "#")])).toBeNull();
    expect(await problem([label(" https://redx.test/1 ", "https://redx.test/l")])).toBeNull();
    expect(await problem([label("https://other.test/1")])).toBe(PARCEL_LINK_REFUSED);
    expect(await problem([label(), label("", "https://other.test/1")])).toBe(PARCEL_LINK_REFUSED);
    for (const number of ["https://other.test", "other.test/PA-1234", "redx.test/1"]) {
      expect(await problem([label("", "", number)])).toBe(PARCEL_NUMBER_ADDRESS);
    }
    expect(await problem([label()], { courier: "Van, see other.test" })).toBe(COURIER_NAME_ADDRESS);
    for (const courier of ["pathao", "S. A. Paribahan", "Local van", "নিজস্ব গাড়ি", undefined]) {
      expect(await problem([label()], { courier })).toBeNull();
    }
  });

  it("a message about a parcel without a link leads to the shop's own tracking page", () => {
    const url = (tracking_url: string | null, locale: "en" | "bn" = "en") =>
      varsForOrder({
        locale,
        order: { display_id: 1, total: 100 },
        store: { name: "Shop", url: "https://shop.test" },
        shipment: { courier: "Local van", tracking_number: "PA-1234", tracking_url },
      } as unknown as OrderEmailData).tracking_url;
    expect(url("https://redx.test/1")).toBe("https://redx.test/1");
    expect(url(null)).toBe("https://shop.test/track-order");
    expect(url(null, "bn")).toBe("https://shop.test/bn/track-order");
  });

  it("a link that the parcel has already is no change", async () => {
    const old = "http://other.test/1";
    expect(await problem([label(old)], { fulfillmentId: "ful_1" }, [old])).toBeNull();
    expect(await problem([label(`${old}2`)], { fulfillmentId: "ful_1" }, [old])).toBe(
      PARCEL_LINK_REFUSED,
    );
    expect(await problem([label(old)], {}, [old])).toBe(PARCEL_LINK_REFUSED); // a new parcel
  });
});
