import {
  discontinuedSnapshot,
  isRedirectedToSuccessor,
  validateDiscontinuedPayload,
  validateReverseChain,
  validateSuccessorTarget,
} from "../discontinued";
import { guardSuccessorMetadata, guardSuccessorMetadataBatch } from "../../api/middlewares";
import { findIncomingRedirectIds } from "../discontinued";
import { publicMetadata, type ImportProduct } from "../import-catalogue";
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

  describe("reverse chains and search exclusion (issue 179 review M1, L1, L2)", () => {
    it("detects redirected products only when all three flags hold", () => {
      expect(
        isRedirectedToSuccessor({
          manufacturer_discontinued: true,
          redirect_to_successor: true,
          successor_id: "prod_2",
        }),
      ).toBe(true);
      expect(
        isRedirectedToSuccessor({
          manufacturer_discontinued: true,
          redirect_to_successor: false,
          successor_id: "prod_2",
        }),
      ).toBe(false);
      expect(
        isRedirectedToSuccessor({
          manufacturer_discontinued: true,
          redirect_to_successor: true,
          successor_id: "   ",
        }),
      ).toBe(false);
      expect(isRedirectedToSuccessor(null)).toBe(false);
    });

    it("refuses turning redirect on when another product already redirects to this product", () => {
      expect(validateReverseChain(true, ["prod_x"])).toMatch(/chain/i);
      expect(validateReverseChain(true, [])).toBeNull();
      expect(validateReverseChain(false, ["prod_x"])).toBeNull();
    });

    it("core POST /admin/products/:id: a full-metadata save goes through without touching the successor keys (L2')", () => {
      const status = jest.fn().mockReturnThis();
      const json = jest.fn();
      const next = jest.fn();
      // As the admin's "Edit metadata" screen sends it: the whole object, the successor keys
      // unchanged, one other key edited.
      const body = {
        metadata: {
          manufacturer_discontinued: true,
          successor_id: "prod_2",
          redirect_to_successor: true,
          warranty: 24,
        } as Record<string, unknown>,
      };
      const validatedBody = { metadata: { ...body.metadata } };
      guardSuccessorMetadata({ body, validatedBody } as never, { status, json } as never, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(status).not.toHaveBeenCalled();
      // Stripped from the write: Medusa merges metadata, so the stored values stay.
      for (const meta of [body.metadata, validatedBody.metadata]) {
        expect(meta).toEqual({ manufacturer_discontinued: true, warranty: 24 });
      }

      // A changed successor is stripped too: only /discontinued can set it.
      const changed = { metadata: { successor_id: "prod_9" } as Record<string, unknown> };
      guardSuccessorMetadata({ body: changed } as never, { status, json } as never, next);
      // Nothing left to write: no metadata change (an empty object would wipe it, issue 817).
      expect(changed.metadata).toBeUndefined();
      expect(status).not.toHaveBeenCalled();

      // Turning manufacturer_discontinued off via core route clears redirect_to_successor
      const off = {
        metadata: {
          manufacturer_discontinued: false,
          redirect_to_successor: true,
        } as Record<string, unknown>,
      };
      const next2 = jest.fn();
      guardSuccessorMetadata({ body: off } as never, { status, json } as never, next2);
      expect(next2).toHaveBeenCalledTimes(1);
      expect(off.metadata).toEqual({
        manufacturer_discontinued: false,
        redirect_to_successor: false,
      });
    });
  });

  it("a write of guarded keys only leaves the stored metadata alone (issue 817)", () => {
    // Medusa replaces product metadata with an empty object instead of merging it.
    const body: { metadata?: Record<string, unknown>; title: string } = {
      metadata: { successor_id: "prod_x", in_stock_min: 2 },
      title: "T",
    };
    guardSuccessorMetadata({ body } as never, {} as never, () => undefined);
    expect(body).toEqual({ title: "T" });
  });

  it("an empty or null metadata is not sent on: it would replace what is stored (issue 1627)", () => {
    for (const metadata of [{}, null]) {
      const body = { metadata, title: "T" };
      guardSuccessorMetadata({ body } as never, {} as never, () => undefined);
      expect(body).toEqual({ title: "T" });
    }
    // One key is still cleared the way Medusa's merge expects: sent as an empty string.
    const clear = { metadata: { note: "", successor_id: "prod_x" } };
    guardSuccessorMetadata({ body: clear } as never, {} as never, () => undefined);
    expect(clear).toEqual({ metadata: { note: "" } });
    // Anything that is not a metadata object is left for Medusa's validation to refuse.
    const text = { metadata: "x" };
    guardSuccessorMetadata({ body: text } as never, {} as never, () => undefined);
    expect(text).toEqual({ metadata: "x" });
  });

  describe("guardSuccessorMetadataBatch (issue 1316)", () => {
    it("strips the successor keys from every create and update item", () => {
      const next = jest.fn();
      const mk = () => ({
        create: [
          { title: "A", metadata: { successor_id: "prod_1", redirect_to_successor: true, w: 1 } },
        ],
        update: [
          { id: "prod_2", metadata: { successor_id: "prod_1", manufacturer_discontinued: false } },
          { id: "prod_3" },
        ],
        delete: ["prod_4"],
      });
      const body = mk();
      const validatedBody = mk();
      guardSuccessorMetadataBatch({ body, validatedBody } as never, {} as never, next);
      expect(next).toHaveBeenCalledTimes(1);
      for (const b of [body, validatedBody]) {
        expect(b.create[0]!.metadata).toEqual({ w: 1 });
        expect(b.update[0]!.metadata).toEqual({
          manufacturer_discontinued: false,
          redirect_to_successor: false,
        });
        expect(b.update[1]).toEqual({ id: "prod_3" });
        expect(b.delete).toEqual(["prod_4"]);
      }
    });

    it("passes a body without arrays through", () => {
      const next = jest.fn();
      guardSuccessorMetadataBatch({ body: undefined } as never, {} as never, next);
      guardSuccessorMetadataBatch({ body: { create: "x" } } as never, {} as never, next);
      expect(next).toHaveBeenCalledTimes(2);
    });
  });

  describe("catalogue loader (issue 1316)", () => {
    it("never writes the successor keys, even if the merged file carries them", () => {
      const p = {
        name: "A",
        model_number: null,
        mpn: null,
        warranty: null,
        content: null,
        metadata: { successor_id: "prod_1", redirect_to_successor: true, unit: "pcs" },
      } as unknown as ImportProduct;
      const meta = publicMetadata(p, "published" as never);
      expect(meta).not.toHaveProperty("successor_id");
      expect(meta).not.toHaveProperty("redirect_to_successor");
      expect(meta).toHaveProperty("unit", "pcs");
    });
  });

  describe("findIncomingRedirectIds (issue 1316)", () => {
    it("queries by metadata.successor_id and keeps only active redirects", async () => {
      const listProducts = jest.fn().mockResolvedValue([
        {
          id: "prod_a",
          metadata: {
            manufacturer_discontinued: true,
            redirect_to_successor: true,
            successor_id: "prod_x",
          },
        },
        {
          id: "prod_b",
          metadata: {
            manufacturer_discontinued: true,
            redirect_to_successor: false,
            successor_id: "prod_x",
          },
        },
        {
          id: "prod_x",
          metadata: {
            manufacturer_discontinued: true,
            redirect_to_successor: true,
            successor_id: "prod_x",
          },
        },
      ]);
      const ids = await findIncomingRedirectIds({ listProducts }, "prod_x");
      expect(ids).toEqual(["prod_a"]);
      expect(listProducts).toHaveBeenCalledTimes(1);
      expect(listProducts.mock.calls[0]![0]).toEqual({ metadata: { successor_id: "prod_x" } });
      expect(listProducts.mock.calls[0]![1]).not.toMatchObject({ take: 10_000 });
    });
  });
});
