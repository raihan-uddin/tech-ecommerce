import { randomBytes } from "node:crypto";
import { getUpcomingScheduledPublishHandler } from "@payloadcms/ui/utilities/schedulePublishHandler";
import { type Payload, restoreVersionOperation } from "payload";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { DEFAULT_ROLES, type RoleKey } from "@technova/permissions";
import { INFO_PAGES } from "../src/lib/cms/info-pages";
import { CMS_ROLES } from "../src/payload/access";
import { schedulePublish } from "../src/payload/schedule-publish";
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
    expect(claims!.by).toBe(String(users.writer!.id));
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

  // The admin's "Schedule publish" drawer, as a staff member uses it.
  const reqAs = async (role: string) =>
    (await import("payload")).createLocalReq(
      { user: { ...users[role]!, collection: "users" } as never },
      payload,
    );
  const doc = (id: number) => ({ relationTo: "posts" as const, value: String(id) });
  const schedule = async (role: string, id: number, type = "publish") =>
    (await schedulePublish({
      type,
      doc: doc(id),
      date: new Date(Date.now() + 60 * 60_000),
      req: await reqAs(role),
    } as never)) as { message?: string; error?: string };
  const upcoming = async (id: number) =>
    (await getUpcomingScheduledPublishHandler({
      id,
      collectionSlug: "posts",
      req: await reqAs("content_seo"),
    } as never)) as { id: number }[];
  const pool = () =>
    (payload.db as unknown as { pool: { query(q: string): Promise<unknown> } }).pool;
  const makeDue = () =>
    pool().query(
      "UPDATE payload_jobs SET wait_until = now() - interval '1 second' WHERE completed_at IS NULL",
    );
  /** A writer's complete draft in English and Bangla. */
  const draftPost = async (slug: string) => {
    const as = { user: users.writer, overrideAccess: false } as const;
    const post = await payload.create({
      collection: "posts",
      locale: "en",
      draft: true,
      data: {
        title: `Title ${slug}`,
        slug,
        type: "how-to",
        author: authorId,
        contentUpdatedAt: "2026-12-24T00:00:00.000Z",
        body: body as never,
      },
      ...as,
    });
    const data = { title: "নির্ধারিত লেখা", body: body as never };
    await payload.update({
      collection: "posts",
      id: post.id,
      locale: "bn",
      draft: true,
      data,
      ...as,
    });
    return post;
  };

  it("scheduled publish (issue 580): hidden until its time, then live once with one ping of each kind, even with two runners; unscheduling; a scheduled unpublish", async () => {
    const { getPayload } = await import("payload");
    const { default: config } = await import("../src/payload.config.ts");
    const { mapCatalogue } = await import("../src/lib/cms/map.ts");
    const { guideSitemapEntries } = await import("../src/lib/cms/sitemap-entries.ts");
    const { draftArticle } = await import("../src/lib/cms/preview-draft.ts");
    // As the shop reads guides (lib/data/cms.ts), and the sitemap made from them.
    const shop = async () => {
      const read = { overrideAccess: false, locale: "all", pagination: false } as const;
      const [posts, authors] = await Promise.all([
        payload.find({ collection: "posts", depth: 2, draft: false, ...read }),
        payload.find({ collection: "authors", depth: 1, ...read }),
      ]);
      const catalogue = mapCatalogue(posts.docs, authors.docs);
      const sitemap = guideSitemapEntries(catalogue, "https://shop.example.test", ["en", "bn"]);
      return JSON.stringify([catalogue, sitemap]);
    };

    const domain = (JSON.parse(process.env.TN_SITE ?? "{}") as { domains: string[] }).domains[0]!;
    const pings: { to: "indexnow" | "shop"; body: { urlList?: string[]; tags?: string[] } }[] = [];
    vi.stubGlobal("fetch", (url: string | URL, init: { body: string }) => {
      const to = String(url).startsWith("https://api.indexnow.org") ? "indexnow" : "shop";
      pings.push({ to, body: JSON.parse(init.body) });
      return Promise.resolve(new Response("{}"));
    });
    vi.stubEnv("INDEXNOW_KEY", "indexnow-test-key");
    vi.stubEnv("SITE_URL", `https://${domain}`);
    vi.stubEnv("STOREFRONT_INTERNAL_URL", "http://shop.invalid");
    vi.stubEnv("CMS_REVALIDATE_SECRET", randomBytes(32).toString("hex"));
    const { signalTimes } = await import("../src/payload/shop-signal.ts");
    Object.assign(signalTimes, { check: 20, pause: 0 });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
    try {
      const slug = `timed-${run}`;
      const { id } = await draftPost(slug);
      const { id: dropped } = await draftPost(`dropped-${run}`);
      await expect(schedule("writer", id)).rejects.toThrow(/not allowed/i);
      for (const each of [id, dropped])
        expect((await schedule("content_seo", each)).message).toBeTruthy();

      // Before its time: no visitor query shows it, not even one asking for drafts.
      const visitor = { overrideAccess: false } as const;
      const hidden = async () => {
        const where = { slug: { equals: slug } };
        for (const draft of [false, true]) {
          const found = await payload.find({ collection: "posts", where, draft, ...visitor });
          expect(found.docs).toEqual([]);
          await expect(
            payload.findByID({ collection: "posts", id, draft, ...visitor }),
          ).rejects.toThrow();
        }
        expect(await shop()).not.toContain(slug);
      };
      await payload.jobs.run({ silent: true });
      await hidden();
      await expect(payload.findVersions({ collection: "posts", ...visitor })).rejects.toThrow(
        /not allowed/i,
      );
      // The queue itself (document ids and times) is nobody's to read or write, staff included.
      for (const user of [undefined, users.writer, users.owner]) {
        const as = { collection: "payload-jobs", user, ...visitor } as const;
        await expect(payload.find(as)).rejects.toThrow(/not allowed/i);
        const data = { taskSlug: "schedulePublish", input: { doc: doc(id) } } as const;
        await expect(payload.create({ ...as, data })).rejects.toThrow(/not allowed/i);
      }
      // Staff can still preview it, and saving and scheduling told nobody.
      const preview = await draftArticle(payload, String(id), "en");
      expect(preview.kind === "article" && preview.card.title).toBe(`Title ${slug}`);
      await settle();
      expect(pings).toEqual([]);

      // Unscheduled: gone from the drawer, and it never goes live.
      const [event] = await upcoming(dropped);
      await schedulePublish({ deleteID: event!.id, req: await reqAs("content_seo") } as never);
      expect(await upcoming(dropped)).toEqual([]);
      expect(await upcoming(id)).toHaveLength(1);

      // Its time comes while two CMS processes check the queue at the same moment.
      const second = await getPayload({ config, key: `second-${run}` });
      expect(second).not.toBe(payload);
      // Closed only at the end: the one that publishes still reads the database for its signal.
      onTestFinished(() => second.destroy());
      await makeDue();
      const before = Date.now();
      await Promise.all(
        [payload, second, payload, second].map((p) => p.jobs.run({ silent: true })),
      );
      const live = await payload.findByID({ collection: "posts", id, ...visitor });
      expect(live._status).toBe("published");
      // The job saves in English only: the "Bangla: translated" flag still follows the stored text.
      expect(live.bangla).toBe("translated");
      expect(Date.parse(live.publishedAt!)).toBeGreaterThanOrEqual(before);
      expect(await shop()).toContain(`https://shop.example.test/bn/guides/${slug}`);
      expect(await shop()).not.toContain(`dropped-${run}`);
      await payload.jobs.run({ silent: true });
      // The signals leave after the save, on a busy machine well after it. Once both are out, a
      // short wait shows that no second one follows.
      await vi.waitFor(() => expect(new Set(pings.map((p) => p.to)).size).toBe(2), 10_000);
      await settle();
      const path = `/guides/${slug}`;
      expect(pings.filter((p) => p.to === "indexnow").map((p) => p.body.urlList)).toEqual([
        [`https://${domain}${path}`, `https://${domain}/bn${path}`],
      ]);
      expect(pings.filter((p) => p.to === "shop").map((p) => p.body.tags)).toEqual([["cms:posts"]]);
      const published = await payload.findVersions({
        collection: "posts",
        where: { parent: { equals: id }, "version._status": { equals: "published" } },
      });
      expect(published.totalDocs).toBe(1);

      // The next edit waits as a draft: visitors keep the live text, and nobody is told.
      pings.length = 0;
      const data = { title: `Next title ${run}` };
      await payload.update({ collection: "posts", id, locale: "en", draft: true, data });
      const seen = await payload.findByID({ collection: "posts", id, ...visitor });
      expect(seen.title).toBe(`Title ${slug}`);
      const asked = await payload.find({ collection: "posts", draft: true, ...visitor });
      expect(JSON.stringify([asked.docs, await shop()])).not.toContain(data.title);
      await settle();
      expect(pings).toEqual([]);

      // A scheduled unpublish drops it from the shop's cache too, although a newer draft exists.
      expect((await schedule("content_seo", id, "unpublish")).message).toBeTruthy();
      await makeDue();
      await payload.jobs.run({ silent: true });
      await hidden();
      await vi.waitFor(() => expect(pings).not.toEqual([]), 10_000);
      await settle();
      expect(pings.map((p) => [p.to, p.body.tags])).toEqual([["shop", ["cms:posts"]]]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 60_000);

  it("while a publish is waiting, a writer cannot change what goes live: save, bulk edit or restore (issue 580)", async () => {
    const as = { user: users.writer, overrideAccess: false } as const;
    const { id } = await draftPost(`approved-${run}`);
    const older = (
      await payload.findVersions({ collection: "posts", where: { parent: { equals: id } } })
    ).docs[0]!;
    const title = { title: `Not approved ${run}` };
    const save = (user = users.writer, language?: string) =>
      payload.update({
        collection: "posts",
        id,
        draft: true,
        data: title,
        ...as,
        user,
        ...(language ? { req: { i18n: { language } } as never } : {}),
      });
    expect((await schedule("content_seo", id)).message).toBeTruthy();

    const refused = "Scheduled for publishing; ask an editor to unschedule it.";
    await expect(save()).rejects.toThrow(refused);
    await expect(save(users.writer, "bn-BD")).rejects.toThrow(/সময়সূচি বাতিল/);
    const bulk = await payload.update({
      collection: "posts",
      where: { id: { equals: id } },
      draft: true,
      data: title,
      ...as,
    });
    expect(bulk.docs).toEqual([]);
    expect(bulk.errors).toMatchObject([{ id, message: refused }]);
    // As the REST route restores to a draft (the Local API ignores `draft`).
    await expect(
      restoreVersionOperation({
        collection: payload.collections.posts,
        id: older.id,
        draft: true,
        overrideAccess: false,
        req: await reqAs("writer"),
      }),
    ).rejects.toThrow(refused);

    // An editor may still correct it, and that is what goes live.
    await payload.update({
      collection: "posts",
      id,
      draft: true,
      data: { title: `Corrected ${run}` },
      ...as,
      user: users.content_seo,
    });
    await makeDue();
    await payload.jobs.run({ silent: true });
    const live = await payload.findByID({ collection: "posts", id, overrideAccess: false });
    expect(live.title).toBe(`Corrected ${run}`);
    // Nothing is waiting any more: the writer drafts the next version. A waiting unpublish, which
    // publishes no text, does not stop them either.
    await save();
    await schedule("content_seo", id, "unpublish");
    await save();
    const [event] = await upcoming(id);
    await schedulePublish({ deleteID: event!.id, req: await reqAs("content_seo") } as never);

    // Pages follow the same rule.
    const doc = { relationTo: "pages", value: String(pageId) };
    const queued = await schedulePublish({
      type: "publish",
      doc,
      date: new Date(Date.now() + 60 * 60_000),
      req: await reqAs("content_seo"),
    } as never);
    expect(queued).toMatchObject({ message: expect.any(String) });
    await expect(
      payload.update({ collection: "pages", id: pageId, draft: true, data: title, ...as }),
    ).rejects.toThrow(refused);
    await payload.delete({ collection: "payload-jobs", where: { completedAt: { exists: false } } });
  }, 60_000);

  it("a draft that is missing a required field cannot be scheduled, and the check changes nothing (issue 580)", async () => {
    const { id } = await payload.create({
      collection: "posts",
      locale: "en",
      draft: true,
      data: { title: `No author ${run}`, slug: `no-author-${run}`, type: "how-to" },
    });
    const versions = () =>
      payload.countVersions({ collection: "posts", where: { parent: { equals: id } } });
    const before = (await versions()).totalDocs;
    const answer = await schedule("content_seo", id);
    expect(answer.message).toBeUndefined();
    expect(answer.error).toMatch(/Author/i);
    expect(await upcoming(id)).toEqual([]);

    // Complete: scheduled, and the check itself neither publishes nor saves a version.
    const data = { author: authorId, contentUpdatedAt: "2026-12-24T00:00:00.000Z" };
    await payload.update({ collection: "posts", id, draft: true, data });
    expect((await schedule("content_seo", id)).message).toBeTruthy();
    expect((await versions()).totalDocs).toBe(before + 1);
    expect((await payload.findByID({ collection: "posts", id }))._status).toBe("draft");
    expect(await upcoming(id)).toHaveLength(1);
    await payload.delete({ collection: "payload-jobs", where: { completedAt: { exists: false } } });
  }, 60_000);

  it("a publish is not scheduled from a page that shows an older version than the newest one (issue 1741)", async () => {
    const { id } = await draftPost(`stale-${run}`);
    const save = (title: string) =>
      payload.update({ collection: "posts", id, locale: "en", draft: true, data: { title } });
    const send = async (openedAt: unknown, language = "en", type = "publish") => {
      const req = await reqAs("content_seo");
      req.i18n.language = language as never;
      const date = new Date(Date.now() + 60 * 60_000);
      return (await schedulePublish({ type, doc: doc(id), date, req, openedAt } as never)) as {
        message?: string;
        error?: string;
      };
    };
    // What the edit screen holds after it loaded, and after its own save.
    const opened = await payload.findByID({ collection: "posts", id, draft: true });
    const newer = await save(`Newer ${run}`);
    expect(Date.parse(newer.updatedAt)).toBeGreaterThan(Date.parse(opened.updatedAt));

    expect((await send(opened.updatedAt)).error).toMatch(/newer version was saved/);
    expect((await send(opened.updatedAt, "bn-BD")).error).toMatch(/নতুন একটি সংস্করণ/);
    expect(await upcoming(id)).toEqual([]);
    // Unpublishing puts no text on the site: allowed from an older page.
    expect((await send(opened.updatedAt, "en", "unpublish")).message).toBeTruthy();
    // The page that made the newest save, and the same page after a reload.
    expect((await send(newer.updatedAt)).message).toBeTruthy();
    await payload.delete({ collection: "payload-jobs", where: { completedAt: { exists: false } } });
    const reloaded = await payload.findByID({ collection: "posts", id, draft: true });
    expect((await send(reloaded.updatedAt)).message).toBeTruthy();
    await payload.delete({ collection: "payload-jobs", where: { completedAt: { exists: false } } });
  }, 60_000);

  it("publishing one language: the live document's Bangla flag says what is live, the draft keeps its own (issue 1741)", async () => {
    const flags = async (id: number) => {
      const read = { collection: "posts", id } as const;
      const live = await payload.findByID({ ...read, draft: false, locale: "all" });
      const draft = await payload.findByID({ ...read, draft: true });
      return {
        live: live.bangla,
        liveTitle: (live.title as unknown as { bn?: string }).bn ?? null,
        draft: draft.bangla,
      };
    };
    const { id } = await draftPost(`one-language-${run}`);
    const date = new Date(Date.now() + 60 * 60_000);
    const req = await reqAs("content_seo");
    const queued = { type: "publish", doc: doc(id), date, localeToPublish: "en", req };
    expect(await schedulePublish(queued as never)).toHaveProperty("message");
    await makeDue();
    await payload.jobs.run({ silent: true });
    // Only the English is live; the draft still has its Bangla.
    expect(await flags(id)).toEqual({ live: "missing", liveTitle: null, draft: "translated" });

    // Then the Bangla too ("Publish in বাংলা").
    await payload.update({
      collection: "posts",
      id,
      locale: "bn",
      publishSpecificLocale: "bn",
      data: { _status: "published" },
    });
    expect(await flags(id)).toEqual({
      live: "translated",
      liveTitle: "নির্ধারিত লেখা",
      draft: "translated",
    });

    // Bangla emptied in a draft, then only English published: the live Bangla stays.
    await payload.update({
      collection: "posts",
      id,
      locale: "bn",
      draft: true,
      data: { title: "" },
    });
    await payload.update({
      collection: "posts",
      id,
      locale: "en",
      publishSpecificLocale: "en",
      data: { _status: "published" },
    });
    expect(await flags(id)).toEqual({
      live: "translated",
      liveTitle: "নির্ধারিত লেখা",
      draft: "missing",
    });
  }, 60_000);

  it("a job cut off by a restart is released once, or removed when its work was done; failed and overdue ones are shown (issue 580)", async () => {
    const { releaseStuckJobs, scheduleNotes } = await import("../src/payload/scheduled-jobs.ts");
    const cutOff = (id: number, minutes: number) =>
      pool().query(
        `UPDATE payload_jobs SET processing = true, wait_until = now() - interval '${minutes} minutes',
           updated_at = now() - interval '${minutes} minutes' WHERE input->'doc'->>'value' = '${id}'`,
      );
    const notes = async (id: number, language = "en") =>
      (await scheduleNotes(payload, "posts", id, language)).map((n) => [n.state, n.text]);
    const status = async (id: number) =>
      (await payload.findByID({ collection: "posts", id }))._status;
    // What the CMS container's own timer does before each check of the queue.
    const tick = () => payload.config.jobs.shouldAutoRun!(payload);

    const { id } = await draftPost(`cut-off-${run}`);
    await schedule("content_seo", id);
    expect(await notes(id)).toEqual([["waiting", expect.stringMatching(/^Publishes on /)]]);
    // Still inside the 10 minutes: another process may be running it.
    await cutOff(id, 9);
    await tick();
    await payload.jobs.run({ silent: true });
    expect(await status(id)).toBe("draft");
    expect(await notes(id)).toEqual([["overdue", expect.stringMatching(/publish is overdue/)]]);
    expect((await notes(id, "bn-BD"))[0]![1]).toMatch(/এখনও হয়নি/);
    // Longer: released by two processes at once, and still run once.
    await cutOff(id, 11);
    const warn = vi.spyOn(payload.logger, "warn");
    await Promise.all([releaseStuckJobs(payload), releaseStuckJobs(payload), tick()]);
    warn.mockRestore();
    await Promise.all([payload.jobs.run({ silent: true }), payload.jobs.run({ silent: true })]);
    expect(await status(id)).toBe("published");
    const published = await payload.countVersions({
      collection: "posts",
      where: { parent: { equals: id }, "version._status": { equals: "published" } },
    });
    expect(published.totalDocs).toBe(1);
    expect(await notes(id)).toEqual([]);

    // Cut off after it had published: running it again would publish the editor's next draft.
    await schedule("content_seo", id);
    await cutOff(id, 11);
    await payload.update({ collection: "posts", id, data: { _status: "published" } });
    await payload.update({ collection: "posts", id, draft: true, data: { title: "Not ready" } });
    await tick();
    await payload.jobs.run({ silent: true });
    const live = await payload.findByID({ collection: "posts", id, overrideAccess: false });
    expect(live.title).toBe(`Title cut-off-${run}`);
    expect(await notes(id)).toEqual([]);

    // Fails when it runs (a required field was emptied after scheduling): shown until it is
    // published after all.
    const failing = (await draftPost(`failing-${run}`)).id;
    await schedule("content_seo", failing);
    const author = { author: null as never };
    await payload.update({ collection: "posts", id: failing, draft: true, data: author });
    await makeDue();
    await payload.jobs.run({ silent: true });
    expect(await status(failing)).toBe("draft");
    expect(await notes(failing)).toEqual([["failed", expect.stringMatching(/publish failed/)]]);
    const fixed = { author: authorId, _status: "published" as const };
    await payload.update({ collection: "posts", id: failing, data: fixed });
    expect(await notes(failing)).toEqual([]);
  }, 60_000);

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
