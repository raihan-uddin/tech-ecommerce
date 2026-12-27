import { MATRIX } from "../../../lib/rbac/matrix";
import { mayChoose, notArrivedBody } from "../not-arrived";

describe("the parcel came back or is lost (issue 1965)", () => {
  it("is sent only when it is complete: goods that are gone need a reason", () => {
    expect(notArrivedBody("", "", null)).toBeNull();
    expect(notArrivedBody("sellable", " ", null)).toEqual({ result: "came_back", sellable: true });
    expect(notArrivedBody("sellable", "ab", null)).toBeNull();
    expect(notArrivedBody("damaged", " ", null)).toBeNull();
    expect(notArrivedBody("damaged", " Box crushed ", null)).toEqual({
      result: "came_back",
      sellable: false,
      note: "Box crushed",
    });
    expect(notArrivedBody("lost", "Courier says so", "loc_1")).toEqual({
      result: "lost",
      note: "Courier says so",
      location_id: "loc_1",
    });
    // The server asked for a location and none is chosen yet.
    expect(notArrivedBody("lost", "Courier says so", "")).toBeNull();
  });

  it("of today's roles, exactly the Owner and the Manager can say that a parcel is lost", () => {
    const who = Object.entries(MATRIX.roles)
      .filter(([, r]) => r.permissions.includes("orders.fulfil"))
      .filter(([, r]) => mayChoose((p) => r.permissions.includes(p)).includes("lost"));
    expect(who.map(([key]) => key).sort()).toEqual(["manager", "owner"]);
  });
});
