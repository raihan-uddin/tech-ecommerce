import { randomBytes } from "node:crypto";
import type { Payload } from "payload";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Every test here talks to a real database: on a busy machine one can take longer than Vitest's
// 5 s without anything being wrong (issue 2084). Tests with their own limit keep it.
vi.setConfig({ testTimeout: 30_000 });

// Local smoke test of the CMS against a real, throwaway Postgres (issue 1303). Skipped unless
// PAYLOAD_SMOKE_DATABASE_URL points at an EMPTY database (it runs the migrations and creates
// the first account). See apps/storefront/README.md "CMS (Payload)".
const url = process.env.PAYLOAD_SMOKE_DATABASE_URL;

describe.skipIf(!url)("CMS Local API smoke (Postgres)", () => {
  let payload: Payload;
  const run = Date.now().toString(36);
  // Made up per run: no password or secret is written in the test.
  const pw = randomBytes(12).toString("base64url");

  beforeAll(async () => {
    process.env.PAYLOAD_DATABASE_URL = url;
    process.env.PAYLOAD_SECRET ??= randomBytes(32).toString("hex");
    process.env.PAYLOAD_OWNER_EMAIL = `owner-${run}@example.test`;
    // onInit runs before this test's migrate(). Skip the seed until the tables exist.
    process.env.PAYLOAD_SEED_PAGES = "off";
    const { getPayload } = await import("payload");
    const { default: config } = await import("../src/payload.config.ts");
    payload = await getPayload({ config });
    const { signalTimes } = await import("../src/payload/shop-signal.ts");
    // A failed signal is dropped: a retry would hold up the signals of the tests after it.
    Object.assign(signalTimes, { check: 20, checkLimit: 500, pause: 0, retry: [0], giveUp: 0 });
    await payload.db.migrate();
    delete process.env.PAYLOAD_SEED_PAGES;
  }, 120_000);

  afterAll(async () => {
    await payload?.destroy();
  });

  const user = (email: string) =>
    payload
      .find({ collection: "users", where: { email: { equals: email } }, limit: 1 })
      .then((r) => r.docs[0]!);

  it("makes the first account the owner, whatever role was asked", async () => {
    const { totalDocs } = await payload.count({ collection: "users" });
    expect(totalDocs, "PAYLOAD_SMOKE_DATABASE_URL must be an empty database").toBe(0);
    // Only the owner's address (PAYLOAD_OWNER_EMAIL) can claim an empty CMS.
    await expect(
      payload.create({
        collection: "users",
        data: {
          email: `someone-${run}@example.test`,
          password: pw,
          name: "x",
          role: "owner",
        },
      }),
    ).rejects.toThrow(/owner's address/);
    const owner = await payload.create({
      collection: "users",
      data: {
        email: `owner-${run}@example.test`,
        password: pw,
        name: "Owner",
        role: "writer",
      },
    });
    expect(owner.role).toBe("owner");
  });

  it("lets the owner add a writer and a Content & SEO account; a writer cannot add staff", async () => {
    const owner = await user(`owner-${run}@example.test`);
    for (const role of ["writer", "content_seo"] as const) {
      const doc = await payload.create({
        collection: "users",
        data: {
          email: `${role}-${run}@example.test`,
          password: pw,
          name: role,
          role,
        },
        user: owner,
        overrideAccess: false,
      });
      expect(doc.role).toBe(role);
    }
    const writer = await user(`writer-${run}@example.test`);
    await expect(
      payload.create({
        collection: "users",
        data: {
          email: `x-${run}@example.test`,
          password: pw,
          name: "x",
          role: "owner",
        },
        user: writer,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/not allowed/i);
  });

  it("writes an author and a draft article in English and বাংলা, hidden from visitors", async () => {
    const writer = await user(`writer-${run}@example.test`);
    const author = await payload.create({
      collection: "authors",
      locale: "en",
      data: { name: "Rafiq Hasan", slug: "", role: "CCTV technician", bio: "Fits cameras." },
      user: writer,
      overrideAccess: false,
    });
    expect(author.slug).toBe("rafiq-hasan");
    // A profile on the site is changed by someone who may publish, not by a writer.
    const bnRole = { role: "সিসিটিভি টেকনিশিয়ান" };
    await expect(
      payload.update({
        collection: "authors",
        id: author.id,
        locale: "bn",
        data: bnRole,
        user: writer,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/not allowed/i);
    const editor = await user(`content_seo-${run}@example.test`);
    await payload.update({
      collection: "authors",
      id: author.id,
      locale: "bn",
      data: bnRole,
      user: editor,
      overrideAccess: false,
    });

    const post = await payload.create({
      collection: "posts",
      locale: "en",
      draft: true,
      data: {
        title: `NVR vs XVR ${run}`,
        type: "comparison",
        shortAnswer: "Pick an NVR for IP cameras.",
      },
      user: writer,
      overrideAccess: false,
    });
    expect(post._status).toBe("draft");
    expect(post.slug).toBe(`nvr-vs-xvr-${run}`);
    await payload.update({
      collection: "posts",
      id: post.id,
      locale: "bn",
      draft: true,
      data: { title: `এনভিআর বনাম এক্সভিআর ${run}` },
      user: writer,
      overrideAccess: false,
    });

    const bn = await payload.findByID({
      collection: "posts",
      id: post.id,
      locale: "bn",
      draft: true,
      user: writer,
      overrideAccess: false,
    });
    expect(bn.title).toBe(`এনভিআর বনাম এক্সভিআর ${run}`);
    // No English fallback on /bn.
    expect(bn.shortAnswer ?? null).toBeNull();

    const visitors = await payload.find({
      collection: "posts",
      where: { slug: { equals: post.slug } },
      overrideAccess: false,
    });
    expect(visitors.totalDocs).toBe(0);

    // A writer cannot publish.
    await expect(
      payload.update({
        collection: "posts",
        id: post.id,
        data: { _status: "published" },
        user: writer,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/not allowed/i);
  });

  it.each(["posts", "pages"] as const)(
    "%s: any number of drafts without an address; publishing one is refused (issue 2121)",
    async (collection) => {
      const editor = await user(`content_seo-${run}@example.test`);
      const as = { collection, user: editor, overrideAccess: false } as const;
      // What the "Create" page saves when it opens, in either language, and an emptied field.
      const drafts = [];
      for (const [locale, data] of [
        ["en", {}],
        ["en", {}],
        ["bn", { title: "ক্যামেরা" }],
        ["en", { slug: "" }],
      ] as const)
        drafts.push(await payload.create({ ...as, locale, draft: true, data: data as never }));
      expect(drafts.map((doc) => doc.slug)).toEqual([null, null, null, null]);

      const { id } = drafts[0]!;
      const publish = payload.update({
        ...as,
        id,
        locale: "bn",
        data: { title: "ক্যামেরা", _status: "published" } as never,
      });
      await expect(publish).rejects.toMatchObject({
        data: { errors: expect.arrayContaining([expect.objectContaining({ path: "slug" })]) },
      });

      // An address stays when a later save does not send it.
      const slug = collection === "posts" ? "first-camera" : "about";
      await payload.update({ ...as, id, locale: "en", draft: true, data: { slug } as never });
      const data = { title: "Another title" } as never;
      const saved = await payload.update({ ...as, id, locale: "en", draft: true, data });
      expect(saved.slug).toBe(slug);

      // Saved with an empty address before issue 2121: it still opens and saves.
      const old = drafts[1]!.id;
      const { drizzle } = payload.db as unknown as {
        drizzle: { execute(sql: string): Promise<unknown> };
      };
      await drizzle.execute(`UPDATE ${collection} SET slug = '' WHERE id = ${old}`);
      await drizzle.execute(
        `UPDATE _${collection}_v SET version_slug = '' WHERE parent_id = ${old}`,
      );
      expect((await payload.findByID({ ...as, id: old, draft: true })).slug).toBe("");
      const again = { ...as, id: old, locale: "bn", draft: true } as const;
      const resaved = await payload.update({ ...again, data: { title: "ক্যামেরা" } as never });
      expect(resaved.slug).toBeNull();
      for (const doc of drafts) await payload.delete({ collection, id: doc.id });
    },
    30_000,
  );

  it("publishes only with a real author and an Updated date, then visitors see it", async () => {
    const editor = await user(`content_seo-${run}@example.test`);
    const { docs } = await payload.find({
      collection: "posts",
      where: { slug: { equals: `nvr-vs-xvr-${run}` } },
      draft: true,
    });
    const post = docs[0]!;
    await expect(
      payload.update({
        collection: "posts",
        id: post.id,
        data: { _status: "published" },
        user: editor,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/Author.*Updated|Updated.*Author/s);

    const author = (await payload.find({ collection: "authors", limit: 1 })).docs[0]!;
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
                text: Array(450).fill("word").join(" "),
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
    const published = await payload.update({
      collection: "posts",
      id: post.id,
      locale: "en",
      data: {
        _status: "published",
        author: author.id,
        contentUpdatedAt: "2026-12-16T00:00:00.000Z",
        body: body as never,
      },
      user: editor,
      overrideAccess: false,
    });
    expect(published._status).toBe("published");
    expect(published.publishedAt).toBeTruthy();
    expect(published.readingTime).toBe(2);

    const visitors = await payload.find({
      collection: "posts",
      where: { slug: { equals: post.slug } },
      overrideAccess: false,
    });
    expect(visitors.totalDocs).toBe(1);
  });

  it("tells the shop about a change once other connections can read it, never when rolled back (issue 586)", async () => {
    const live = { overrideAccess: false, locale: "en" } as const;
    const where = { slug: { equals: `nvr-vs-xvr-${run}` } };
    const { id, title: before } = (await payload.find({ collection: "posts", where, ...live }))
      .docs[0]!;
    // The shop: on each signal it reads what a visitor may see, on a connection of its own.
    const signals: { tags: string[]; title?: string }[] = [];
    vi.stubEnv("STOREFRONT_INTERNAL_URL", "http://shop.invalid");
    vi.stubEnv("CMS_REVALIDATE_SECRET", randomBytes(32).toString("hex"));
    vi.stubGlobal("fetch", async (_url: URL, init: { body: string }) => {
      const { docs } = await payload.find({ collection: "posts", where, ...live });
      signals.push({ ...JSON.parse(init.body), title: docs[0]?.title });
      return new Response("{}");
    });
    const next = async () => {
      await vi.waitFor(() => expect(signals).toHaveLength(1), 10_000);
      return signals.pop();
    };
    const none = async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(signals).toEqual([]);
    };
    const publish = (title: string, req?: { transactionID: number | string }) =>
      payload.update({
        collection: "posts",
        id,
        locale: "en",
        data: { title, _status: "published" },
        ...(req && { req }),
      });
    const tags = ["cms:posts"];
    const { signalTimes } = await import("../src/payload/shop-signal.ts");
    try {
      const transactionID = (await payload.db.beginTransaction())!;
      await publish("Rolled back", { transactionID });
      await payload.db.rollbackTransaction(transactionID);
      await none();
      // The short limit was for the save that never comes. The others get the live one: a save that
      // a slow machine commits after more than half a second is not given up.
      signalTimes.checkLimit = 30_000;

      // A slow save: nothing is sent before its commit.
      const slow = (await payload.db.beginTransaction())!;
      await publish("Read by the shop at once", { transactionID: slow });
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(signals).toEqual([]);
      await payload.db.commitTransaction(slow);
      expect(await next()).toEqual({ tags, title: "Read by the shop at once" });

      // Unpublished, then live again as it was.
      await payload.update({ collection: "posts", id, data: { _status: "draft" } });
      expect(await next()).toEqual({ tags, title: undefined });
      await publish(before);
      expect(await next()).toEqual({ tags, title: before });

      // Created live, then deleted.
      const made = await payload.create({
        collection: "authors",
        data: { name: "Short stay", slug: `short-stay-${run}`, role: "Editor" } as never,
      });
      expect((await next())?.tags).toEqual(tags);
      await payload.delete({ collection: "authors", id: made.id });
      expect((await next())?.tags).toEqual(tags);

      // The menus: a publish does, a draft over the live menus does not.
      await payload.updateGlobal({ slug: "menus", data: { _status: "published" } });
      expect((await next())?.tags).toEqual(["cms:menus"]);
      // The short limit again: this draft is never seen as saved, and under the long one its search
      // would go on after this test and could signal in a later one.
      signalTimes.checkLimit = 500;
      await payload.updateGlobal({ slug: "menus", draft: true, data: { _status: "draft" } });
      await none();
    } finally {
      signalTimes.checkLimit = 500;
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 30_000);

  it("a writer cannot change, unpublish or restore the live article; a draft save keeps it live", async () => {
    const writer = await user(`writer-${run}@example.test`);
    const post = (
      await payload.find({ collection: "posts", where: { slug: { equals: `nvr-vs-xvr-${run}` } } })
    ).docs[0]!;
    const as = { user: writer, overrideAccess: false as const };
    await expect(
      payload.update({ collection: "posts", id: post.id, data: { title: "Hacked" }, ...as }),
    ).rejects.toThrow(/not allowed/i);
    await expect(
      payload.update({ collection: "posts", id: post.id, data: { _status: "draft" }, ...as }),
    ).rejects.toThrow(/not allowed/i);
    const { docs: versions } = await payload.findVersions({
      collection: "posts",
      limit: 1,
      sort: "createdAt",
    });
    await expect(
      payload.restoreVersion({ collection: "posts", id: versions[0]!.id, ...as }),
    ).rejects.toThrow(/not allowed/i);

    await payload.update({
      collection: "posts",
      id: post.id,
      draft: true,
      data: { title: `Draft ${run}` },
      ...as,
    });
    const live = await payload.find({
      collection: "posts",
      where: { id: { equals: post.id } },
      overrideAccess: false,
    });
    expect(live.docs[0]?.title).toBe(`NVR vs XVR ${run}`);
    expect(live.docs[0]?._status).toBe("published");
  });

  it("a writer cannot publish by duplicating a published article", async () => {
    const writer = await user(`writer-${run}@example.test`);
    const post = (
      await payload.find({ collection: "posts", where: { slug: { equals: `nvr-vs-xvr-${run}` } } })
    ).docs[0]!;
    expect(post._status).toBe("published");
    const before = (await payload.count({ collection: "posts", overrideAccess: false })).totalDocs;
    let copy: { _status?: string | null } | undefined;
    try {
      copy = await payload.duplicate({
        collection: "posts",
        id: post.id,
        data: { slug: `copy-${run}` },
        user: writer,
        overrideAccess: false,
      });
    } catch (error) {
      expect(String(error)).toMatch(/not allowed/i);
    }
    if (copy) expect(copy._status).toBe("draft");
    // Visitors see exactly what they saw before.
    expect((await payload.count({ collection: "posts", overrideAccess: false })).totalDocs).toBe(
      before,
    );
  });

  it("keeps the owner: passwords of 12+, no last-owner removal or demotion, no reset mail", async () => {
    const owner = await user(`owner-${run}@example.test`);
    await expect(
      payload.create({
        collection: "users",
        data: {
          email: `short-${run}@example.test`,
          password: "Short-pw-1",
          name: "s",
          role: "writer",
        },
        user: owner,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/12 characters/);
    await expect(
      payload.update({
        collection: "users",
        id: owner.id,
        data: { role: "manager" },
        user: owner,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/at least one owner/);
    await expect(
      payload.delete({ collection: "users", id: owner.id, user: owner, overrideAccess: false }),
    ).rejects.toThrow(/at least one owner/);
    await expect(
      payload.forgotPassword({
        collection: "users",
        data: { email: owner.email },
        disableEmail: true,
      }),
    ).rejects.toThrow(/not available/);
  });

  it("refuses an image over 40 million pixels and re-encodes the others", async () => {
    const writer = await user(`writer-${run}@example.test`);
    const big = await sharp({
      create: { width: 8000, height: 6000, channels: 3, background: { r: 128, g: 128, b: 128 } },
    })
      .png()
      .toBuffer();
    await expect(
      payload.create({
        collection: "media",
        locale: "en",
        data: { alt: "Too big" },
        file: { data: big, mimetype: "image/png", name: `big-${run}.png`, size: big.length },
        user: writer,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/problem while uploading/i);

    const small = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 128, g: 128, b: 128 } },
    })
      .withExif({ IFD0: { Copyright: "secret-gps" } })
      .jpeg()
      .toBuffer();
    expect(small.includes("secret-gps")).toBe(true);
    const doc = await payload.create({
      collection: "media",
      locale: "en",
      data: { alt: "Small" },
      file: { data: small, mimetype: "image/jpeg", name: `small-${run}.jpg`, size: small.length },
      user: writer,
      overrideAccess: false,
    });
    expect(doc.width).toBe(64);
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const stored = readFileSync(
      join(String(payload.collections.media.config.upload.staticDir), doc.filename!),
    );
    expect(stored.includes("secret-gps")).toBe(false);
    await payload.delete({ collection: "media", id: doc.id });
  });

  it("seeds every info page as a draft, hides it, and shows it after publish", async () => {
    const { INFO_PAGES } = await import("../src/lib/cms/info-pages.ts");
    const { seedMissingPages } = await import("../src/payload/seed-pages.ts");
    const privacyBody = [
      "# Privacy policy",
      "",
      "## In short",
      "",
      "- One point.",
      "",
      "## What we collect",
      "",
      "Name.",
      "",
      "Last updated: 1 December 2026",
    ].join("\n");
    const created = await seedMissingPages(payload, {
      privacy: {
        en: { title: "Privacy policy", status: "approved", body: privacyBody },
        bn: {
          title: "গোপনীয়তা নীতি",
          status: "approved",
          body: "# গোপনীয়তা\n\n## সংক্ষেপে\n\n- একটি।\n",
        },
      },
    });
    expect(created).toBe(INFO_PAGES.length);

    const seeded = await payload.find({
      collection: "pages",
      draft: true,
      overrideAccess: true,
      limit: 100,
      pagination: false,
    });
    expect(seeded.docs.map((page) => page.slug).sort()).toEqual(
      INFO_PAGES.map((page) => page.slug).sort(),
    );
    expect(seeded.docs.every((page) => page._status === "draft")).toBe(true);
    const returns = seeded.docs.find((page) => page.slug === "returns");
    expect(returns?.title).toBe("Return and replacement");

    const privacy = seeded.docs.find((page) => page.slug === "privacy")!;
    await payload.update({
      collection: "pages",
      id: privacy.id,
      locale: "en",
      draft: true,
      overrideAccess: true,
      context: { disableRevalidate: true },
      data: { title: "Edited privacy" },
    });
    expect(
      await seedMissingPages(payload, {
        privacy: { en: { title: "Replaced", status: "approved", body: "no" } },
      }),
    ).toBe(0);
    const edited = await payload.findByID({
      collection: "pages",
      id: privacy.id,
      locale: "en",
      draft: true,
      overrideAccess: true,
    });
    expect(edited.title).toBe("Edited privacy");
    expect(edited.layout?.some((block) => block.blockType === "inShort")).toBe(true);
    expect(edited.layout?.some((block) => block.blockType === "section")).toBe(true);

    const hidden = await payload.find({
      collection: "pages",
      where: { slug: { equals: "privacy" } },
      overrideAccess: false,
    });
    expect(hidden.totalDocs).toBe(0);

    const writer = await user(`writer-${run}@example.test`);
    await expect(
      payload.update({
        collection: "pages",
        id: privacy.id,
        data: { _status: "published" },
        user: writer,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/not allowed/i);

    const editor = await user(`content_seo-${run}@example.test`);
    const published = await payload.update({
      collection: "pages",
      id: privacy.id,
      locale: "en",
      data: { _status: "published", title: "Edited privacy" },
      user: editor,
      overrideAccess: false,
    });
    expect(published._status).toBe("published");
    const visitors = await payload.find({
      collection: "pages",
      where: { slug: { equals: "privacy" } },
      locale: "all",
      overrideAccess: false,
    });
    expect(visitors.totalDocs).toBe(1);
    expect(visitors.docs[0]?.title).toMatchObject({ en: "Edited privacy" });
    const stillDraft = await payload.find({
      collection: "pages",
      where: { slug: { equals: "returns" } },
      overrideAccess: false,
    });
    expect(stillDraft.totalDocs).toBe(0);

    await expect(
      payload.create({
        collection: "pages",
        draft: true,
        overrideAccess: true,
        data: { title: "Nope", slug: "not-a-page", pageType: "info" },
      }),
    ).rejects.toThrow(/shop's pages/);
  });

  // Several draft saves, each one reading pages and versions. CI's Postgres needs more than 5s.
  it("refuses a menu link that would 404, and shows the menu only after publish", async () => {
    const { emptyCatalogue } = await import("../src/lib/cms/menu-target.ts");
    const writer = await user(`writer-${run}@example.test`);
    const editor = await user(`content_seo-${run}@example.test`);
    const asWriter = { user: writer, overrideAccess: false as const };
    const quiet = { context: { disableRevalidate: true } };
    // Payload's top-level message names the field. The sentence staff read is on the field error.
    const fieldError = async (run: () => Promise<unknown>, pattern: RegExp) => {
      const error = await run().then(
        () => null,
        (err: unknown) => err,
      );
      expect(error).toMatchObject({
        data: { errors: [expect.objectContaining({ message: expect.stringMatching(pattern) })] },
      });
    };

    // A draft save keeps a bad link and lists it as a warning (review L2); publishing refuses it.
    type LinkType = "category" | "brand" | "page" | "path";
    const draftWarnings = async (
      megaItems: { label: string; link: { type: LinkType; value: string } }[],
      context: Record<string, unknown> = quiet.context,
    ) => {
      await payload.updateGlobal({
        slug: "menus",
        draft: true,
        locale: "en",
        data: { megaItems },
        context,
        ...asWriter,
      });
      const draft = await payload.findGlobal({
        slug: "menus",
        draft: true,
        overrideAccess: true,
        locale: "en",
      });
      return draft.linkWarnings ?? null;
    };
    const returnsLink = [
      { label: "Returns", link: { type: "page" as LinkType, value: "returns" } },
    ];
    expect(await draftWarnings(returnsLink)).toMatch(/^Menu item 1 \(Returns\): .*not published/);
    expect(
      await draftWarnings([
        { label: "Away", link: { type: "path", value: "https://example.com" } },
      ]),
    ).toMatch(/starts with/);
    expect(
      await draftWarnings([{ label: "Cameras", link: { type: "category", value: "cctv" } }], {
        disableRevalidate: true,
        menuCatalogue: emptyCatalogue({ catalogue: false }),
      }),
    ).toMatch(/unreachable/);
    await fieldError(
      () =>
        payload.updateGlobal({
          slug: "menus",
          locale: "en",
          data: { _status: "published", megaItems: returnsLink },
          user: editor,
          overrideAccess: false,
          ...quiet,
        }),
      /not published/,
    );
    // A seeded page that was never published still has its Markdown file, so its link is fine.
    const content = process.env.TN_CONTENT;
    process.env.TN_CONTENT = JSON.stringify({
      returns: { en: { title: "Returns", status: "approved", body: "x" } },
    });
    try {
      expect(await draftWarnings(returnsLink)).toBeNull();
    } finally {
      if (content === undefined) delete process.env.TN_CONTENT;
      else process.env.TN_CONTENT = content;
    }

    await payload.updateGlobal({
      slug: "menus",
      draft: true,
      locale: "en",
      data: {
        megaItems: [{ label: "Privacy", link: { type: "page", value: "privacy" } }],
        footerColumns: [
          {
            heading: "Help",
            links: [{ label: "Privacy", link: { type: "page", value: "privacy" } }],
          },
        ],
      },
      ...quiet,
      ...asWriter,
    });
    const hidden = await payload.findGlobal({ slug: "menus", overrideAccess: false, locale: "en" });
    expect(hidden.megaItems ?? []).toHaveLength(0);

    await expect(
      payload.updateGlobal({
        slug: "menus",
        locale: "en",
        data: { _status: "published" },
        ...quiet,
        ...asWriter,
      }),
    ).rejects.toThrow(/not allowed/i);

    const published = await payload.updateGlobal({
      slug: "menus",
      locale: "en",
      data: {
        _status: "published",
        megaItems: [{ label: "Privacy", link: { type: "page", value: "privacy" } }],
        footerColumns: [
          {
            heading: "Help",
            links: [{ label: "Privacy", link: { type: "page", value: "privacy" } }],
          },
        ],
      },
      user: editor,
      overrideAccess: false,
      ...quiet,
    });
    expect(published._status).toBe("published");
    const visitors = await payload.findGlobal({
      slug: "menus",
      overrideAccess: false,
      locale: "en",
    });
    expect(visitors.megaItems?.[0]?.label).toBe("Privacy");

    await payload.updateGlobal({
      slug: "menus",
      draft: true,
      locale: "en",
      data: {
        megaItems: [{ label: "Secret draft", link: { type: "page", value: "privacy" } }],
      },
      ...quiet,
      ...asWriter,
    });
    const still = await payload.findGlobal({ slug: "menus", overrideAccess: false, locale: "en" });
    expect(still.megaItems?.[0]?.label).toBe("Privacy");
  }, 30_000);

  it("a never-published draft keeps the file; only an unpublished page is hidden (review H1)", async () => {
    const { loadPageSnapshot } = await import("../src/lib/cms/page-snapshot.ts");
    // From the test above: privacy is published, the other seeded pages were never published.
    const before = await loadPageSnapshot(payload);
    expect(before.status).toEqual({ privacy: "published" });
    expect(before.pages.map((page) => page.slug)).toEqual(["privacy"]);

    const editor = await user(`content_seo-${run}@example.test`);
    const privacy = (
      await payload.find({
        collection: "pages",
        where: { slug: { equals: "privacy" } },
        draft: true,
        overrideAccess: true,
        limit: 1,
      })
    ).docs[0]!;
    await payload.update({
      collection: "pages",
      id: privacy.id,
      data: { _status: "draft" },
      user: editor,
      overrideAccess: false,
    });
    const after = await loadPageSnapshot(payload);
    expect(after.status).toEqual({ privacy: "unpublished" });
    expect(after.pages).toEqual([]);
  });

  it("publishes a scheduled article and page at their time, not before, and never for a writer (issue 580)", async () => {
    const { loadPageSnapshot } = await import("../src/lib/cms/page-snapshot.ts");
    const editor = await user(`content_seo-${run}@example.test`);
    const writer = await user(`writer-${run}@example.test`);
    const author = (await payload.find({ collection: "authors", limit: 1 })).docs[0]!;
    const quiet = { context: { disableRevalidate: true } };
    const draft = (slug: string) =>
      payload.create({
        collection: "posts",
        locale: "en",
        draft: true,
        data: {
          title: slug,
          slug,
          type: "how-to",
          author: author.id,
          contentUpdatedAt: "2026-12-24T00:00:00.000Z",
        },
        ...quiet,
      });
    const post = await draft(`scheduled-${run}`);
    const writers = await draft(`scheduled-by-writer-${run}`);
    // A seeded page no other test touches (the job runs with the clock ahead).
    const refund = (
      await payload.find({
        collection: "pages",
        where: { slug: { equals: "refund" } },
        draft: true,
        limit: 1,
      })
    ).docs[0]!;

    // Queued the way the admin's "Schedule publish" does: the document, and who scheduled it.
    const at = new Date(Date.now() + 60 * 60_000);
    const schedule = (relationTo: "posts" | "pages", id: number, by: { id: number }) =>
      payload.jobs.queue({
        task: "schedulePublish",
        input: {
          type: "publish",
          doc: { relationTo, value: String(id) },
          user: { relationTo: "users", value: by.id },
        } as never,
        waitUntil: at,
      });
    await schedule("posts", post.id, editor);
    await schedule("pages", refund.id, editor);
    await schedule("posts", writers.id, writer);

    const live = async (slug: string) =>
      (
        await payload.find({
          collection: "posts",
          where: { slug: { equals: slug } },
          overrideAccess: false,
        })
      ).totalDocs;

    // The shop is told about the publish with the usual signed ping.
    process.env.STOREFRONT_INTERNAL_URL = "http://shop.invalid";
    process.env.CMS_REVALIDATE_SECRET = randomBytes(32).toString("hex");
    const pings: string[] = [];
    vi.stubGlobal("fetch", (_url: URL, init: { body: string }) => {
      pings.push(init.body);
      return Promise.resolve(new Response("{}"));
    });
    try {
      // One minute before the time: nothing happens.
      vi.useFakeTimers({ toFake: ["Date"], now: at.getTime() - 60_000 });
      await payload.jobs.run({ silent: true });
      expect(await live(post.slug!)).toBe(0);
      expect((await loadPageSnapshot(payload)).status.refund).not.toBe("published");
      expect(pings).toEqual([]);

      vi.setSystemTime(at.getTime() + 1000);
      await payload.jobs.run({ silent: true });
      expect(await live(post.slug!)).toBe(1);
      expect((await loadPageSnapshot(payload)).status.refund).toBe("published");
      // A writer cannot publish, so a job in a writer's name publishes nothing.
      expect(await live(writers.slug!)).toBe(0);
      await vi.waitFor(() => {
        expect(pings.some((body) => body.includes("cms:posts"))).toBe(true);
        expect(pings.some((body) => body.includes("cms:pages"))).toBe(true);
      }, 10_000);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      delete process.env.STOREFRONT_INTERNAL_URL;
      delete process.env.CMS_REVALIDATE_SECRET;
    }
  }, 30_000);

  it("runs queued jobs only from the CMS container's own timer (issue 580)", async () => {
    // The REST endpoint /cms/api/payload-jobs/run is closed, even to the owner.
    const owner = await user(`owner-${run}@example.test`);
    expect(await payload.config.jobs.access?.run?.({ req: { user: owner } as never })).toBe(false);
    // This process is not the CMS container (PAYLOAD_ADMIN is not "on"): no timer.
    expect(payload.config.jobs.autoRun).toEqual([]);
  });

  it("refuses an image without alt text; Bangla alt is optional once English is there (issue 583)", async () => {
    const editor = await user(`content_seo-${run}@example.test`);
    const data = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 128, g: 128, b: 128 } },
    })
      .png()
      .toBuffer();
    const upload = (locale: "en" | "bn", alt: string | undefined) =>
      payload.create({
        collection: "media",
        locale,
        data: alt === undefined ? {} : { alt },
        file: { data, mimetype: "image/png", name: `alt-${locale}-${run}.png`, size: data.length },
        user: editor,
        overrideAccess: false,
      });
    await expect(upload("en", undefined)).rejects.toThrow(/Alt/);
    await expect(upload("en", "  ")).rejects.toThrow(/Alt/);
    await expect(upload("bn", undefined)).rejects.toThrow(/Alt/);

    const doc = await upload("en", "A dome camera");
    const save = (locale: "en" | "bn", alt: string) =>
      payload.update({
        collection: "media",
        id: doc.id,
        locale,
        data: { alt },
        user: editor,
        overrideAccess: false,
      });
    await expect(save("en", "")).rejects.toThrow(/Alt/);
    // Bangla left empty: the shop shows the English alt on /bn.
    expect((await save("bn", "")).alt ?? "").toBe("");
    expect((await save("bn", "ডোম ক্যামেরা")).alt).toBe("ডোম ক্যামেরা");
    const all = await payload.findByID({ collection: "media", id: doc.id, locale: "all" });
    expect(all.alt).toEqual({ en: "A dome camera", bn: "ডোম ক্যামেরা" });
    await payload.delete({ collection: "media", id: doc.id });
  });

  it("sends a published page to IndexNow once, in each written language (issue 586)", async () => {
    const domain = (JSON.parse(process.env.TN_SITE ?? "{}") as { domains: string[] }).domains[0]!;
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response(null, { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("INDEXNOW_KEY", "indexnow-test-key");
    vi.stubEnv("SITE_URL", `https://${domain}`);
    try {
      const editor = await user(`content_seo-${run}@example.test`);
      const as = { user: editor, overrideAccess: false };
      const privacy = (
        await payload.find({
          collection: "pages",
          where: { slug: { equals: "privacy" } },
          draft: true,
          limit: 1,
        })
      ).docs[0]!;
      const save = (locale: "en" | "bn", data: Record<string, unknown>, draft = false) =>
        payload.update({ collection: "pages", id: privacy.id, locale, data, draft, ...as });
      const urls = () =>
        fetchMock.mock.calls.map(
          ([, init]) => (JSON.parse(String(init.body)) as { urlList: string[] }).urlList,
        );

      // A draft save in either language tells nobody.
      await save("bn", { title: "" }, true);
      await save("en", { title: "Privacy policy" }, true);
      expect(fetchMock).not.toHaveBeenCalled();

      await save("en", { _status: "published" });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(urls()[0]).toEqual([`https://${domain}/privacy`]);

      // The save still answers in the language it was made in.
      const bn = await save("bn", { title: "গোপনীয়তা নীতি", _status: "published" });
      expect(bn.title).toBe("গোপনীয়তা নীতি");
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(urls()[1]).toEqual([`https://${domain}/privacy`, `https://${domain}/bn/privacy`]);

      await save("en", { _status: "draft" });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 30_000);

  /** A rich-text body of one paragraph. */
  const words = (text: string) =>
    ({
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
              { type: "text", version: 1, text, detail: 0, format: 0, mode: "normal", style: "" },
            ],
          },
        ],
      },
    }) as never;

  it("flags an article with no Bangla title or text as not translated, and the list can filter on it (issue 580)", async () => {
    const writer = await user(`writer-${run}@example.test`);
    const as = { user: writer, overrideAccess: false as const, draft: true as const };
    const post = await payload.create({
      collection: "posts",
      locale: "en",
      // The flag is worked out, never taken from the request.
      data: {
        title: `Flagged ${run}`,
        type: "how-to",
        body: words("English text"),
        bangla: "translated",
      },
      ...as,
    });
    expect(post.bangla).toBe("missing");
    const save = (locale: "en" | "bn", data: Record<string, unknown>) =>
      payload.update({ collection: "posts", id: post.id, locale, data, ...as });
    // The admin list reads the newest version (draft: true) and filters on the stored value.
    const listed = async (status: "missing" | "translated") =>
      (
        await payload.find({
          collection: "posts",
          draft: true,
          where: { and: [{ bangla: { equals: status } }, { id: { equals: post.id } }] },
          user: writer,
          overrideAccess: false,
        })
      ).totalDocs;
    expect(await listed("missing")).toBe(1);

    // A Bangla title alone is not a translation; an empty editor is not text.
    expect((await save("bn", { title: "বাংলা শিরোনাম" })).bangla).toBe("missing");
    expect((await save("bn", { body: words("  ") })).bangla).toBe("missing");
    expect((await save("bn", { body: words("বাংলা লেখা") })).bangla).toBe("translated");
    expect(await listed("translated")).toBe(1);
    expect(await listed("missing")).toBe(0);
    // An English save keeps it, and cannot change it by hand.
    expect((await save("en", { title: `Flagged again ${run}`, bangla: "missing" })).bangla).toBe(
      "translated",
    );
    // Published as translated: the flag is on the live article too.
    const editor = await user(`content_seo-${run}@example.test`);
    const author = (await payload.find({ collection: "authors", limit: 1 })).docs[0]!;
    const live = await payload.update({
      collection: "posts",
      id: post.id,
      locale: "en",
      data: { _status: "published", author: author.id, contentUpdatedAt: "2026-12-24T00:00:00Z" },
      user: editor,
      overrideAccess: false,
      context: { disableRevalidate: true },
    });
    expect([live._status, live.bangla]).toEqual(["published", "translated"]);
    // Emptying the Bangla title in a draft takes it away again, in the list (the newest version).
    expect((await save("bn", { title: "" })).bangla).toBe("missing");
    expect(await listed("missing")).toBe(1);
  });

  it("flags a page the same way: a Bangla title with Bangla text or blocks (issue 580)", async () => {
    const editor = await user(`content_seo-${run}@example.test`);
    // A seeded page that no other test touches.
    const page = (
      await payload.find({
        collection: "pages",
        where: { slug: { equals: "warranty" } },
        draft: true,
        limit: 1,
      })
    ).docs[0]!;
    const save = (locale: "en" | "bn", data: Record<string, unknown>, draft = true) =>
      payload.update({
        collection: "pages",
        id: page.id,
        locale,
        data,
        draft,
        user: editor,
        overrideAccess: false,
        context: { disableRevalidate: true },
      });
    expect((await save("bn", { title: "", body: "", layout: [] })).bangla).toBe("missing");
    expect((await save("bn", { title: "ওয়ারেন্টি" })).bangla).toBe("missing");
    const blocks = [{ blockType: "section", heading: "মেয়াদ", body: "এক বছর।" }];
    expect((await save("bn", { layout: blocks })).bangla).toBe("translated");
    expect((await save("bn", { layout: [], body: "ভূমিকা" })).bangla).toBe("translated");
    expect((await save("en", { title: "Warranty terms" })).bangla).toBe("translated");
    expect((await save("bn", { body: "" })).bangla).toBe("missing");
    // Published as translated, with blocks (also for the backfill check below).
    const live = await save("bn", { layout: blocks, _status: "published" }, false);
    expect([live._status, live.bangla]).toEqual(["published", "translated"]);
  });

  it("the migration's backfill gives every document and version the flag the save rule gives (issue 580)", async () => {
    const { BACKFILL } = await import("../src/payload/migrations/20261223_210133_bangla_status.ts");
    const pool = (
      payload.db as unknown as {
        pool: { query(q: string): Promise<{ rows: { t: string; id: number; flag: string }[] }> };
      }
    ).pool;
    const tables = [
      ["posts", "bangla"],
      ["_posts_v", "version_bangla"],
      ["pages", "bangla"],
      ["_pages_v", "version_bangla"],
    ] as const;
    const flags = async () =>
      (
        await pool.query(
          tables
            .map(([t, column]) => `SELECT '${t}' AS t, id, "${column}"::text AS flag FROM "${t}"`)
            .join(" UNION ALL ") + " ORDER BY t, id",
        )
      ).rows;
    const saved = await flags();
    // Both values are there, in documents and in versions, or the check proves nothing.
    for (const [t] of tables)
      expect(
        new Set(saved.filter((row) => row.t === t).map((row) => row.flag)),
        `rows of ${t}`,
      ).toEqual(new Set(["missing", "translated"]));
    // As before the migration: no value anywhere.
    for (const [t, column] of tables) await pool.query(`UPDATE "${t}" SET "${column}" = NULL`);
    for (const statement of BACKFILL) await pool.query(statement);
    expect(await flags()).toEqual(saved);
  });

  describe("switching a CMS account off (issue 580)", () => {
    const mail = (name: string) => `${name}-${run}@example.test`;
    const signIn = (email: string) =>
      payload.login({ collection: "users", data: { email, password: pw } });
    /** Who a request carrying this token is, as every CMS request is checked. */
    const whoIs = async (token: string) =>
      (await payload.auth({ headers: new Headers({ Authorization: `JWT ${token}` }) })).user;
    const setDisabled = (id: number, disabled: boolean, by?: { id: number }) =>
      payload.update({
        collection: "users",
        id,
        data: { disabled },
        ...(by ? { user: by, overrideAccess: false } : {}),
      });
    const pool = () =>
      (payload.db as unknown as { pool: { query(q: string): Promise<unknown> } }).pool;
    let leaver: { id: number };

    it("a switched-off account is signed out at once and cannot sign in; the account stays", async () => {
      const owner = await user(mail("owner"));
      leaver = await payload.create({
        collection: "users",
        data: { email: mail("leaver"), password: pw, name: "Leaver", role: "content_seo" },
        user: owner,
        overrideAccess: false,
      });
      // Two sessions (two browsers), both working.
      const first = (await signIn(mail("leaver"))).token!;
      const { mayPreview } = await import("../src/lib/cms/preview-draft.ts");
      expect(await mayPreview(payload, String(leaver.id))).toBe(true);
      const second = (await signIn(mail("leaver"))).token!;
      expect((await whoIs(first))?.id).toBe(leaver.id);
      expect((await whoIs(second))?.id).toBe(leaver.id);

      const log = vi.spyOn(payload.logger, "info");
      const off = await setDisabled(leaver.id, true, owner);
      expect(off.disabled).toBe(true);
      // Logged with ids only (no CMS audit log yet), never the address.
      expect(log).toHaveBeenCalledWith({
        msg: "CMS account switched off",
        account: leaver.id,
        by: owner.id,
      });
      log.mockRestore();

      // Existing sessions end, and no new one starts, even with the right password.
      expect(await whoIs(first)).toBeNull();
      expect(await whoIs(second)).toBeNull();
      await expect(signIn(mail("leaver"))).rejects.toThrow(/switched off/);
      const inBangla = { i18n: { language: "bn-BD" } } as never;
      const data = { email: mail("leaver"), password: pw };
      await expect(payload.login({ collection: "users", data, req: inBangla })).rejects.toThrow(
        "এই অ্যাকাউন্টটি বন্ধ করা আছে। মালিকের সাথে যোগাযোগ করুন।",
      );
      // Its preview links and open previews on the shop stop too; so do those of a deleted account.
      expect(await mayPreview(payload, String(leaver.id))).toBe(false);
      expect(await mayPreview(payload, "999999")).toBe(false);
      // Accounts have no API keys, and a session is the only way to sign in.
      expect(payload.collections.users.config.auth.useAPIKey).toBeFalsy();
      expect(payload.authStrategies.map((s) => s.name)).toEqual(["local-jwt"]);
      expect(
        (await payload.findByID({ collection: "users", id: leaver.id, showHiddenFields: true }))
          .sessions ?? [],
      ).toHaveLength(0);
      // Not deleted: the account is still there for the owner.
      expect((await user(mail("leaver"))).role).toBe("content_seo");
    });

    it("a switched-off account has no rights, even if a request were signed in as it", async () => {
      const { can } = await import("../src/payload/access.ts");
      const off = await user(mail("leaver"));
      for (const key of ["content.view", "content.edit", "content.publish"] as const)
        expect(can(off, key)).toBe(false);
      expect(can({ role: "owner", disabled: true }, "staff.manage")).toBe(false);
      const as = { user: off, overrideAccess: false as const };
      await expect(payload.find({ collection: "users", ...as })).rejects.toThrow(/not allowed/i);
      await expect(
        payload.update({ collection: "users", id: off.id, data: { name: "Back" }, ...as }),
      ).rejects.toThrow(/not allowed/i);
      // Visitors' rights only: published articles, no drafts.
      const seen = await payload.find({ collection: "posts", draft: true, limit: 100, ...as });
      expect(seen.docs.every((post) => post._status === "published")).toBe(true);
      const adminAccess = payload.collections.users.config.access.admin as (args: {
        req: { user: unknown };
      }) => boolean;
      expect(adminAccess({ req: { user: off } })).toBe(false);
    });

    it("a publish scheduled by an account that was then switched off does not happen", async () => {
      const post = (
        await payload.find({
          collection: "posts",
          where: { slug: { equals: `scheduled-by-writer-${run}` } },
          draft: true,
          limit: 1,
        })
      ).docs[0]!;
      const off = await user(mail("leaver"));
      expect(off).toMatchObject({ role: "content_seo", disabled: true });
      const job = await payload.jobs.queue({
        task: "schedulePublish",
        input: {
          type: "publish",
          doc: { relationTo: "posts", value: String(post.id) },
          user: { relationTo: "users", value: off.id },
        } as never,
      });
      await payload.jobs.runByID({ id: job.id, silent: true });
      const now = await payload.findByID({ collection: "posts", id: post.id });
      expect(now._status).toBe("draft");
    });

    it("only the owner switches accounts off or on; nobody switches themselves off", async () => {
      const owner = await user(mail("owner"));
      const editor = await user(mail("content_seo"));
      const writer = await user(mail("writer"));
      // Another person's account: not theirs to change at all.
      await expect(setDisabled(writer.id, true, editor)).rejects.toThrow(/not allowed|not found/i);
      // Their own account: the field is not theirs to set, in either direction.
      await payload.update({
        collection: "users",
        id: editor.id,
        data: { name: "Editor", disabled: true },
        user: editor,
        overrideAccess: false,
      });
      expect((await user(mail("content_seo"))).disabled).toBe(false);
      const off = await user(mail("leaver"));
      await expect(setDisabled(off.id, false, off)).rejects.toThrow(/not allowed/i);
      expect((await user(mail("leaver"))).disabled).toBe(true);
      expect((await signIn(mail("content_seo"))).token).toBeTruthy();
      expect((await user(mail("writer"))).disabled).toBe(false);

      await expect(setDisabled(owner.id, true, owner)).rejects.toThrow(/your own account/);
      expect((await user(mail("owner"))).disabled).toBe(false);
    });

    it("the last owner who can sign in is never switched off, demoted or deleted", async () => {
      const owner = await user(mail("owner"));
      // Without a signed-in user (a script): still refused.
      await expect(setDisabled(owner.id, true)).rejects.toThrow(/at least one owner/);

      const second = await payload.create({
        collection: "users",
        data: { email: mail("owner2"), password: pw, name: "Second owner", role: "owner" },
        user: owner,
        overrideAccess: false,
      });
      // Two owners: one may be switched off...
      expect((await setDisabled(second.id, true, owner)).disabled).toBe(true);
      // ...and then the other is the last one who can sign in, although two have the role.
      await expect(
        payload.update({
          collection: "users",
          id: owner.id,
          data: { role: "writer" },
          user: owner,
          overrideAccess: false,
        }),
      ).rejects.toThrow(/at least one owner/);
      await expect(payload.delete({ collection: "users", id: owner.id })).rejects.toThrow(
        /at least one owner/,
      );
      await expect(setDisabled(owner.id, true)).rejects.toThrow(/at least one owner/);
      // The switched-off owner can be removed: it is not the one keeping the CMS open.
      await payload.delete({
        collection: "users",
        id: second.id,
        user: owner,
        overrideAccess: false,
      });
    });

    // Payload writes the whole account back from an earlier read at sign-in and at a self-save.
    // Without the users_keep_access trigger these undo a switch-off made in between.
    const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    it("a sign-in that is under way does not switch the account back on, and gets no rights", async () => {
      const owner = await user(mail("owner"));
      const { mayPreview } = await import("../src/lib/cms/preview-draft.ts");
      for (const delay of [0, 10, 20, 30, 40, 50]) {
        await setDisabled(leaver.id, false, owner);
        const signingIn = signIn(mail("leaver")).catch(() => null);
        await later(delay);
        await setDisabled(leaver.id, true, owner);
        await signingIn;
        expect([delay, (await user(mail("leaver"))).disabled]).toEqual([delay, true]);
        expect(await mayPreview(payload, String(leaver.id))).toBe(false);
        await expect(signIn(mail("leaver"))).rejects.toThrow(/switched off/);
      }
      // Switched on again: a session that slipped in during the switch-off does not come back.
      await setDisabled(leaver.id, false, owner);
      expect(
        (await payload.findByID({ collection: "users", id: leaver.id, showHiddenFields: true }))
          .sessions ?? [],
      ).toHaveLength(0);
    }, 60_000);

    it("saving one's own name over and over does not undo a switch-off or a role change", async () => {
      const owner = await user(mail("owner"));
      const change = async (data: { disabled?: boolean; role?: "writer" | "content_seo" }) =>
        payload.update({
          collection: "users",
          id: leaver.id,
          data,
          user: owner,
          overrideAccess: false,
        });
      for (const data of [{ disabled: true }, { role: "writer" as const }]) {
        for (let i = 0; i < 4; i++) {
          await change({ disabled: false, role: "content_seo" });
          const self = await user(mail("leaver"));
          let stop = false;
          const saving = Promise.all(
            [1, 2, 3].map(async (n) => {
              while (!stop) {
                await payload
                  .update({
                    collection: "users",
                    id: self.id,
                    data: { name: `Leaver ${n}` },
                    user: self,
                    overrideAccess: false,
                  })
                  .catch(() => null);
              }
            }),
          );
          await later(20);
          await change(data);
          await later(40);
          stop = true;
          await saving;
          expect(await user(mail("leaver"))).toMatchObject(data);
        }
      }
      await setDisabled(leaver.id, true, owner);
    }, 60_000);

    it("two owners at the same moment, or a bulk edit, never leave the CMS without one", async () => {
      const owner = await user(mail("owner"));
      const addOther = () =>
        payload.create({
          collection: "users",
          data: { email: mail("owner3"), password: pw, name: "Third owner", role: "owner" },
        });
      let other = await addOther();
      const isOwner = { role: { equals: "owner" } } as const;
      const working = async () =>
        (
          await payload.count({
            collection: "users",
            where: { and: [isOwner, { disabled: { not_equals: true } }] },
          })
        ).totalDocs;
      const restore = async () => {
        for (const { id } of [owner, other])
          await payload.update({
            collection: "users",
            id,
            data: { role: "owner", disabled: false },
          });
        expect(await working()).toBe(2);
      };
      const as = (by: { id: number }) => ({ user: by as never, overrideAccess: false }) as const;
      const onlyOneRefused = async (answers: PromiseSettledResult<unknown>[]) => {
        const refused = answers.filter((a) => a.status === "rejected");
        expect(refused).toHaveLength(1);
        expect(String(refused[0]!.reason)).toContain("Keep at least one owner");
        expect(await working()).toBe(1);
      };
      for (const data of [{ disabled: true }, { role: "writer" as const }]) {
        for (let i = 0; i < 4; i++) {
          await onlyOneRefused(
            await Promise.allSettled([
              payload.update({ collection: "users", id: other.id, data, ...as(owner) }),
              payload.update({ collection: "users", id: owner.id, data, ...as(other) }),
            ]),
          );
          await restore();
        }
      }
      // One removes the other while being demoted.
      const demoted = { role: "writer" as const };
      await onlyOneRefused(
        await Promise.allSettled([
          payload.delete({ collection: "users", id: other.id, ...as(owner) }),
          payload.update({ collection: "users", id: owner.id, data: demoted, ...as(other) }),
        ]),
      );
      const left = await payload.count({
        collection: "users",
        where: { id: { equals: other.id } },
      });
      if (!left.totalDocs) other = await addOther();
      await restore();

      // Every owner in one bulk edit or removal, handled side by side in one transaction.
      const refusals = [
        await payload.update({
          collection: "users",
          where: isOwner,
          data: demoted,
          ...as(await user(mail("owner"))),
        }),
        await payload.update({ collection: "users", where: isOwner, data: { disabled: true } }),
        await payload.delete({ collection: "users", where: isOwner }),
      ];
      for (const { errors } of refusals) {
        expect(errors.length).toBeGreaterThan(0);
        for (const error of errors) expect(error.message).toContain("Keep at least one owner");
      }
      expect(await working()).toBe(2);
      // The database refuses it too, whatever writes there.
      await expect(pool().query("DELETE FROM users WHERE role = 'owner'")).rejects.toThrow(
        /Keep at least one owner/,
      );
      await payload.delete({ collection: "users", id: other.id });
      expect(await working()).toBe(1);
    }, 60_000);

    it("the migration goes down and up again", async () => {
      const migration = await import("../src/payload/migrations/20261223_211125_user_disabled.ts");
      const { drizzle } = payload.db as unknown as {
        drizzle: { transaction(run: (db: never) => Promise<void>): Promise<void> };
      };
      await expect(
        drizzle.transaction(async (db) => {
          await migration.down({ db } as never);
          await migration.up({ db } as never);
          throw new Error("undo");
        }),
      ).rejects.toThrow("undo");
      expect((await user(mail("leaver"))).disabled).toBe(true);
    });

    it("switched on again by the owner: a new sign-in works, the old sessions stay ended", async () => {
      const owner = await user(mail("owner"));
      const on = await setDisabled(leaver.id, false, owner);
      expect(on.disabled).toBe(false);
      const { token } = await signIn(mail("leaver"));
      expect((await whoIs(token!))?.id).toBe(leaver.id);
    });
  });
});
