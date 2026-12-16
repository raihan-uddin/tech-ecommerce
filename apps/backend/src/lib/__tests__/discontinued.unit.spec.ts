import {
  discontinuedSnapshot,
  validateDiscontinuedPayload,
  validateSuccessorTarget,
} from "../discontinued";
import { findRule } from "../rbac/route-table";

describe("discontinued product validation (issue 179)", () => {
  describe("validateDiscontinuedPayload", () => {
    it("accepts a valid discontinued + successor + redirect payload", () => {
      const res = validateDiscontinuedPayload({
        manufacturer_discontinued: true,
        successor_id: "  prod_new  ",
        redirect_to_successor: true,
      });
      expect(res).toEqual({
        ok: true,
        value: {
          manufacturer_discontinued: true,
          successor_id: "prod_new",
          redirect_to_successor: true,
        },
      });
    });

    it("normalizes blank successor_id to null", () => {
      const res = validateDiscontinuedPayload({
        manufacturer_discontinued: true,
        successor_id: "   ",
        redirect_to_successor: false,
      });
      expect(res).toEqual({
        ok: true,
        value: {
          manufacturer_discontinued: true,
          successor_id: null,
          redirect_to_successor: false,
        },
      });
    });

    it("rejects redirect_to_successor when product is not discontinued", () => {
      const res = validateDiscontinuedPayload({
        manufacturer_discontinued: false,
        successor_id: "prod_new",
        redirect_to_successor: true,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toMatch(/discontinued/i);
    });

    it("rejects redirect_to_successor when successor_id is missing", () => {
      const res = validateDiscontinuedPayload({
        manufacturer_discontinued: true,
        successor_id: null,
        redirect_to_successor: true,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toMatch(/successor/i);
    });

    it("rejects unknown fields and non-object payloads", () => {
      expect(validateDiscontinuedPayload(null).ok).toBe(false);
      expect(validateDiscontinuedPayload([]).ok).toBe(false);
      const extra = validateDiscontinuedPayload({
        manufacturer_discontinued: true,
        extra_key: 1,
      });
      expect(extra.ok).toBe(false);
      if (!extra.ok) expect(extra.error).toContain("extra_key");
    });

    it("rejects non-boolean manufacturer_discontinued and redirect_to_successor", () => {
      expect(validateDiscontinuedPayload({ manufacturer_discontinued: "yes" }).ok).toBe(false);
      expect(
        validateDiscontinuedPayload({
          manufacturer_discontinued: true,
          redirect_to_successor: "yes",
        }).ok,
      ).toBe(false);
    });
  });

  describe("validateSuccessorTarget", () => {
    it("allows clearing the successor", () => {
      expect(validateSuccessorTarget("prod_1", null, null)).toBeNull();
    });

    it("rejects choosing the product itself as its own successor", () => {
      const err = validateSuccessorTarget("prod_1", "prod_1", {
        id: "prod_1",
        status: "published",
      });
      expect(err).toMatch(/own successor/i);
    });

    it("rejects a successor that does not exist", () => {
      const err = validateSuccessorTarget("prod_1", "prod_missing", null);
      expect(err).toMatch(/exist and be published/i);
    });

    it("rejects a successor that is not published", () => {
      const err = validateSuccessorTarget("prod_1", "prod_draft", {
        id: "prod_draft",
        status: "draft",
      });
      expect(err).toMatch(/exist and be published/i);
    });

    it("rejects a redirect chain when successor already redirects", () => {
      const err = validateSuccessorTarget("prod_1", "prod_2", {
        id: "prod_2",
        status: "published",
        metadata: {
          manufacturer_discontinued: true,
          successor_id: "prod_3",
          redirect_to_successor: true,
        },
      });
      expect(err).toMatch(/chain/i);
    });

    it("rejects a loop when successor points back to this product", () => {
      const err = validateSuccessorTarget("prod_1", "prod_2", {
        id: "prod_2",
        status: "published",
        metadata: {
          manufacturer_discontinued: true,
          successor_id: "prod_1",
          redirect_to_successor: false,
        },
      });
      expect(err).toMatch(/loop/i);
    });

    it("accepts a published successor without redirect chain or loop", () => {
      expect(
        validateSuccessorTarget("prod_1", "prod_2", {
          id: "prod_2",
          status: "published",
          metadata: {},
        }),
      ).toBeNull();
    });
  });

  describe("discontinuedSnapshot", () => {
    it("extracts audit snapshot with defaults for empty metadata", () => {
      expect(discontinuedSnapshot(null)).toEqual({
        manufacturer_discontinued: false,
        successor_id: null,
        redirect_to_successor: false,
      });
      expect(
        discontinuedSnapshot({
          manufacturer_discontinued: true,
          successor_id: "prod_2",
          redirect_to_successor: true,
          unrelated: "ignored",
        }),
      ).toEqual({
        manufacturer_discontinued: true,
        successor_id: "prod_2",
        redirect_to_successor: true,
      });
    });
  });

  describe("RBAC registration", () => {
    it("registers POST /admin/products/:id/discontinued under catalogue.edit", () => {
      const rule = findRule("POST", "/admin/products/prod_1/discontinued");
      expect(rule?.need).toEqual({ all: ["catalogue.edit"] });
    });
  });
});
