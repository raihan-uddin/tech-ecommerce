import { randomBytes } from "node:crypto";
import type { Payload } from "payload";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_ROLES, type RoleKey } from "@technova/permissions";
import { INFO_PAGES } from "../src/lib/cms/info-pages";
import { CMS_ROLES } from "../src/payload/access";
import type { User } from "../src/payload-types";

// CMS access per staff role (issues 296 and 853), against a real, throwaway Postgres. Every CMS
// role gets an account; each right below is tried through the Local API as that account
// (overrideAccess: false), so the collections' access rules and hooks decide. What a role should
// be able to do comes from its keys in the role matrix (@technova/permissions), so the test
// follows the matrix and fails when Payload's rules do not.
// Skipped unless PAYLOAD_ACCESS_DATABASE_URL points at an EMPTY database (not the smoke test's).
const url = process.env.PAYLOAD_ACCESS_DATABASE_URL;

/** What a CMS role should be able to do, from its matrix keys. */
function rightsOf(role: RoleKey) {
  const keys = DEFAULT_ROLES[role].permissions;
  return {
    /** Sees draft articles and pages. */
    readDrafts: keys.includes("content.view"),
    /** Saves a new draft article, page draft, menu draft, author and image. */
    writeDrafts: keys.includes("content.edit"),
    /** Publishes, changes what is live, deletes articles; changes authors. */
    publish: keys.includes("content.publish"),
    /** Sees every CMS account and adds new ones. */
    manageStaff: keys.includes("staff.manage"),
  };
}

const body = {
  root: {
    type: "root",
    version: 1,
    direction: null,
    format: "",
    indent: 0,
    children: [
      {
        type: "paragraph",
        version: 1,
        direction: null,
        format: "",
        indent: 0,
        textFormat: 0,
        textStyle: "",
        children: [
          {
            type: "text",
            version: 1,
            text: "A short article body for the access test.",
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
          },
        ],
      },
    ],
  },
};

describe.skipIf(!url)("CMS access per staff role (Postgres)", () => {
  let payload: Payload;
  const run = Date.now().toString(36);
  // Made up per run: no password or secret is written in the test.
  const pw = randomBytes(12).toString("base64url");
  const email = (role: string) => `${role}-${run}@access.test`;
  const users: Record<string, User> = {};
  let authorId: number;
  let liveId: number;
  let pageId: number;
  let image: Buffer;

  /** Resolves true when the call succeeds, false when access refuses it; other errors fail. */
  const allowed = (call: Promise<unknown>) =>
    call.then(
      () => true,
      (err: Error) => {
        if (/not allowed|forbidden/i.test(err.message)) return false;
        throw err;
      },
    );

  beforeAll(async () => {
    process.env.PAYLOAD_DATABASE_URL = url;
    process.env.PAYLOAD_SECRET ??= randomBytes(32).toString("hex");
    process.env.PAYLOAD_OWNER_EMAIL = email("owner");
    process.env.PAYLOAD_SEED_PAGES = "off";
    const { getPayload } = await import("payload");
    const { default: config } = await import("../src/payload.config.ts");
    payload = await getPayload({ config });
    // Empty before anything runs (the config never pushes a schema: no tables until migrate).
    const pool = (
      payload.db as unknown as { pool: { query(q: string): Promise<{ rows: { n: string }[] }> } }
    ).pool;
    const { rows } = await pool.query(
      "SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public'",
    );
    expect(Number(rows[0]!.n), "PAYLOAD_ACCESS_DATABASE_URL must be an empty database").toBe(0);
    await payload.db.migrate();
    users.owner = await payload.create({
      collection: "users",
      data: { email: email("owner"), password: pw, name: "Owner", role: "owner" },
    });
    for (const role of CMS_ROLES.filter((r) => r !== "owner")) {
      users[role] = await payload.create({
        collection: "users",
        data: { email: email(role), password: pw, name: role, role: role as never },
        user: users.owner,
        overrideAccess: false,
      });
    }

    // Shared fixtures, made with full access: an author, a live article, a page draft.
    authorId = (
      await payload.create({
        collection: "authors",
        locale: "en",
        data: { name: `Author ${run}`, slug: "", role: "Technician", bio: "Fits cameras." },
      })
    ).id;
    liveId = (
      await payload.create({
        collection: "posts",
        locale: "en",
        data: {
          title: `Live article ${run}`,
          slug: "",
          type: "comparison",
          shortAnswer: "Already on the site.",
          _status: "published",
          author: authorId,
          contentUpdatedAt: "2026-12-16T00:00:00.000Z",
          body: body as never,
        },
      })
    ).id;
    const page = INFO_PAGES[0]!;
    pageId = (
      await payload.create({
        collection: "pages",
        locale: "en",
        draft: true,
        data: { title: page.title, slug: page.slug, pageType: page.pageType },
      })
    ).id;
    image = await sharp({
      create: { width: 32, height: 24, channels: 3, background: { r: 90, g: 90, b: 90 } },
    })
      .png()
      .toBuffer();
  }, 120_000);

  afterAll(async () => {
    await payload?.destroy();
  });

  it("pinned: a writer cannot publish, only the owner manages staff; no other role gets an account", async () => {
    // Sanity checks on the matrix itself, so a key change that would weaken the rules is seen.
    expect(rightsOf("writer").publish).toBe(false);
    expect(CMS_ROLES.filter((r) => rightsOf(r).manageStaff)).toEqual(["owner"]);
    for (const role of ["sales_showroom", "developer"]) {
      await expect(
        payload.create({
          collection: "users",
          data: { email: email(role), password: pw, name: role, role: role as never },
          user: users.owner,
          overrideAccess: false,
        }),
      ).rejects.toThrow();
    }
  });

  it("visitors see no drafts", async () => {
    const drafts = await payload.find({
      collection: "pages",
      where: { id: { equals: pageId } },
      overrideAccess: false,
    });
    expect(drafts.totalDocs).toBe(0);
  });

  it("draft preview (issue 580): staff get a signed link, the preview shows the draft, visitors keep the published text", async () => {
    const { readPreview } = await import("../src/lib/cms/preview-core.ts");
    const { draftArticle, draftPage } = await import("../src/lib/cms/preview-draft.ts");
    await payload.update({
      collection: "posts",
      id: liveId,
      locale: "en",
      draft: true,
      data: { title: `Unpublished title ${run}` },
      user: users.writer,
      overrideAccess: false,
    });

    // The CMS's Preview button: GET /cms/api/posts/<id>/preview-link.
    const endpoint = (payload.collections.posts.config.endpoints || []).find(
      (e) => e.path === "/:id/preview-link",
    )!;
    const ask = (user: unknown, id: number | string, locale = "en") =>
      endpoint.handler({
        payload,
        user,
        routeParams: { id: String(id) },
        query: { locale },
      } as never);
    const res = await ask(users.writer, liveId, "bn");
    expect(res.status).toBe(303);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const to = new URL(res.headers.get("location")!, "https://shop.example.test");
    expect(to.pathname).toBe("/api/cms-preview");
    const claims = readPreview(to.searchParams.get("token"), "link", process.env.PAYLOAD_SECRET);
    expect(claims).toMatchObject({ collection: "posts", id: String(liveId), locale: "bn" });
    // One minute, and no good as a session cookie.
    expect(claims!.exp - Date.now() / 1000).toBeLessThanOrEqual(60);
    expect(
      readPreview(to.searchParams.get("token"), "session", process.env.PAYLOAD_SECRET),
    ).toBeNull();
    // Nobody signed in, a role with no CMS access, a document that is not there: no link.
    expect((await ask(null, liveId)).status).toBe(403);
    expect((await ask({ role: "sales_showroom" }, liveId)).status).toBe(403);
    expect((await ask(users.writer, 999_999)).status).toBe(404);
    for (const refused of [await ask(null, liveId), await ask(users.writer, 999_999)])
      expect(refused.headers.get("location")).toBeNull();

    // The preview reads the newest saved version; the public read still gives the published one.
    const preview = await draftArticle(payload, String(liveId), "en");
    expect(preview.kind === "article" && preview.card.title).toBe(`Unpublished title ${run}`);
    const live = await payload.findByID({ collection: "posts", id: liveId, overrideAccess: false });
    expect(live.title).toBe(`Live article ${run}`);
    // A page that was never published: previewable, and still not there for visitors.
    expect((await draftPage(payload, String(pageId)))?.en?.title).toBe(INFO_PAGES[0]!.title);
    expect(await draftPage(payload, "999999")).toBeNull();
    expect((await draftArticle(payload, "999999", "en")).kind).toBe("missing");
  });

  for (const role of CMS_ROLES) {
    const rights = rightsOf(role);
    it(`${role}: reads, writes and publishes exactly as the matrix says`, async () => {
      const user = users[role]!;
      const as = { user, overrideAccess: false } as const;
      const got: Record<string, boolean> = {};

      // Can the CMS admin be opened at all (only CMS roles)?
      const adminAccess = payload.collections.users.config.access.admin as (args: {
        req: { user: unknown };
      }) => boolean;
      got.admin = adminAccess({ req: { user } });

      got.readDrafts =
        (
          await payload.find({
            collection: "pages",
            draft: true,
            where: { id: { equals: pageId } },
            ...as,
          })
        ).totalDocs === 1;

      // Drafts: an article, a page draft, a menu draft, an author, an image.
      got.draftArticle = await allowed(
        payload.create({
          collection: "posts",
          locale: "en",
          draft: true,
          data: { title: `Draft by ${role} ${run}`, type: "comparison", shortAnswer: "Draft." },
          ...as,
        }),
      );
      got.draftPage = await allowed(
        payload.update({
          collection: "pages",
          id: pageId,
          locale: "en",
          draft: true,
          data: { updatedLine: `Checked by ${role}` },
          ...as,
        }),
      );
      got.draftMenu = await allowed(
        payload.updateGlobal({ slug: "menus", draft: true, data: {}, ...as }),
      );
      got.newAuthor = await allowed(
        payload.create({
          collection: "authors",
          locale: "en",
          data: { name: `Author by ${role} ${run}`, slug: "", role: "Writer", bio: "Bio." },
          ...as,
        }),
      );
      got.newImage = await allowed(
        payload.create({
          collection: "media",
          locale: "en",
          data: { alt: `Image by ${role}` },
          file: {
            data: image,
            mimetype: "image/png",
            name: `${role}-${run}.png`,
            size: image.length,
          },
          ...as,
        }),
      );

      // Publishing rights: publish a new article, change the live one in place, change an
      // author, delete an article, an image and an author.
      got.publishArticle = await allowed(
        payload.create({
          collection: "posts",
          locale: "en",
          data: {
            title: `Published by ${role} ${run}`,
            slug: "",
            type: "comparison",
            shortAnswer: "Live.",
            _status: "published",
            author: authorId,
            contentUpdatedAt: "2026-12-16T00:00:00.000Z",
            body: body as never,
          },
          ...as,
        }),
      );
      got.changeLive = await allowed(
        payload.update({
          collection: "posts",
          id: liveId,
          locale: "en",
          data: { shortAnswer: `Changed by ${role}` },
          ...as,
        }),
      );
      got.changeAuthor = await allowed(
        payload.update({
          collection: "authors",
          id: authorId,
          locale: "en",
          data: { bio: `Edited by ${role}` },
          ...as,
        }),
      );
      const doomed = await payload.create({
        collection: "posts",
        locale: "en",
        draft: true,
        data: { title: `To delete ${role} ${run}`, type: "comparison", shortAnswer: "Bye." },
      });
      got.deleteArticle = await allowed(
        payload.delete({ collection: "posts", id: doomed.id, ...as }),
      );

      // Staff: every account visible, and adding one.
      got.seeAllStaff =
        (await payload.find({ collection: "users", limit: 100, ...as })).totalDocs ===
        CMS_ROLES.length;
      got.addStaff = await allowed(
        payload.create({
          collection: "users",
          data: {
            email: `new-by-${role}-${run}@access.test`,
            password: pw,
            name: "New",
            role: "writer",
          },
          ...as,
        }),
      );

      expect(got).toEqual({
        admin: true,
        readDrafts: rights.readDrafts,
        draftArticle: rights.writeDrafts,
        draftPage: rights.writeDrafts,
        draftMenu: rights.writeDrafts,
        newAuthor: rights.writeDrafts,
        newImage: rights.writeDrafts,
        publishArticle: rights.publish,
        changeLive: rights.publish,
        changeAuthor: rights.publish,
        deleteArticle: rights.publish,
        seeAllStaff: rights.manageStaff,
        addStaff: rights.manageStaff,
      });
    });
  }
});
