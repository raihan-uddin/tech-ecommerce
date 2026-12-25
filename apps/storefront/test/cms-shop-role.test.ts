import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Every test here talks to a real database: on a busy machine one can take longer than Vitest's
// 5 s without anything being wrong (issue 2084). Tests with their own limit keep it.
vi.setConfig({ testTimeout: 30_000 });

// The shop's read-only role in the CMS database (issue 586): infra/postgres/payload-shop.sql on a
// real Postgres, after all migrations. Skipped unless PAYLOAD_ROLE_DATABASE_URL is a superuser's
// URL to a THROWAWAY Postgres server (the SQL changes rights of the whole server, not of one
// database); it makes and drops its own database and roles.
const admin = process.env.PAYLOAD_ROLE_DATABASE_URL;
const setup = readFileSync(
  new URL("../../../infra/postgres/payload-shop.sql", import.meta.url),
  "utf8",
);

/** Every table the shop must not read. A new table belongs here or in the SQL's own list. */
const REFUSED = [
  "_menus_v",
  "_menus_v_version_footer_columns",
  "_menus_v_version_footer_columns_links",
  "_menus_v_version_footer_columns_links_locales",
  "_menus_v_version_footer_columns_locales",
  "_menus_v_version_mega_items",
  "_menus_v_version_mega_items_columns",
  "_menus_v_version_mega_items_columns_links",
  "_menus_v_version_mega_items_columns_links_locales",
  "_menus_v_version_mega_items_columns_locales",
  "_menus_v_version_mega_items_locales",
  "_pages_v_blocks_in_short",
  "_pages_v_blocks_in_short_items",
  "_pages_v_blocks_section",
  "_pages_v_locales",
  "_posts_v",
  "_posts_v_locales",
  "_posts_v_version_faqs",
  "_posts_v_version_related_products",
  "payload_jobs",
  "payload_jobs_log",
  "payload_kv",
  "payload_locked_documents",
  "payload_locked_documents_rels",
  "payload_migrations",
  "payload_preferences",
  "payload_preferences_rels",
  "users",
  "users_sessions",
];
const READABLE_COUNT = 27;

interface Client {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
  on(event: "notice", listener: (notice: { message?: string }) => void): void;
}

describe.skipIf(!admin)("the shop's role in the CMS database (Postgres)", () => {
  // The driver Payload brings along.
  const own = createRequire(import.meta.url);
  const { Client } = createRequire(own.resolve("@payloadcms/db-postgres"))("pg") as {
    Client: new (options: { connectionString: string }) => Client;
  };
  const run = Date.now().toString(36);
  const cms = `t586_cms_${run}`; // the role and its database, as `payload` is in production
  const shop = `t586_shop_${run}`;
  const other = `t586_other_${run}`;
  // Made up per run.
  const words: Record<string, string> = {
    [cms]: randomBytes(24).toString("hex"),
    [shop]: randomBytes(24).toString("hex"),
  };
  /** `role` null: the superuser. */
  const urlOf = (role: string | null, database: string) => {
    const url = new URL(admin!);
    url.pathname = `/${database}`;
    if (role) [url.username, url.password] = [role, words[role]!];
    return url.toString();
  };
  const as = async <T>(
    role: string | null,
    use: (client: Client) => Promise<T>,
    database = cms,
  ): Promise<T> => {
    const client = new Client({ connectionString: urlOf(role, database) });
    await client.connect();
    try {
      return await use(client);
    } finally {
      await client.end();
    }
  };
  /** Warnings of the last call to `root`. */
  let notices: string[] = [];
  const root = (sql: string, database = cms) =>
    as(
      null,
      (client) => {
        notices = [];
        client.on("notice", (notice) => notices.push(notice.message ?? ""));
        return client.query(sql);
      },
      database,
    );
  /** As deploy.sh runs it: one transaction, the settings in front of the file. */
  const runSetup = (settings: Record<string, string> = {}) => {
    const all = { cms_role: cms, shop_role: shop, shop_password: words[shop]!, ...settings };
    const head = Object.entries(all).map(
      ([key, value]) => `SET LOCAL technova.${key} = '${value.replaceAll("'", "''")}';`,
    );
    return root(
      `BEGIN; SET LOCAL log_min_error_statement = 'panic'; ${head.join(" ")}\n${setup}\nCOMMIT;`,
    );
  };
  const open: Payload[] = [];
  const payloadAs = async (role: string) => {
    vi.resetModules(); // the config reads the address once
    process.env.PAYLOAD_DATABASE_URL = urlOf(role, cms);
    process.env.PAYLOAD_SECRET ??= randomBytes(32).toString("hex");
    process.env.PAYLOAD_SEED_PAGES = "off";
    const { getPayload } = await import("payload");
    const { default: config } = await import("../src/payload.config.ts");
    const payload = await getPayload({ config, key: role });
    open.push(payload);
    return payload;
  };

  beforeAll(async () => {
    await as(
      null,
      async (client) => {
        // Not a throwaway server: stop before anything changes there.
        const apps = "SELECT 1 FROM pg_database WHERE datname = 'medusa'";
        if ((await client.query(apps)).rows.length)
          throw new Error("PAYLOAD_ROLE_DATABASE_URL is a server with a medusa database");
        await client.query(`CREATE ROLE ${cms} LOGIN PASSWORD '${words[cms]}'`);
        await client.query(`CREATE DATABASE ${cms} OWNER ${cms}`);
        // Closed as the setup wants it; one test opens it.
        await client.query(`CREATE DATABASE ${other}`);
        await client.query(`REVOKE ALL ON DATABASE ${other} FROM PUBLIC`);
        await client.query(`REVOKE ALL ON DATABASE ${cms} FROM PUBLIC`);
      },
      "postgres",
    );
    const payload = await payloadAs(cms);
    await payload.db.migrate();
    const { seedMissingPages } = await import("../src/payload/seed-pages.ts");
    delete process.env.PAYLOAD_SEED_PAGES;
    await seedMissingPages(payload);
    const page = (await payload.find({ collection: "pages", draft: true, limit: 1 })).docs[0]!;
    await payload.update({
      collection: "pages",
      id: page.id,
      data: { _status: "published" },
      context: { disableRevalidate: true },
    });
    await runSetup();
  }, 120_000);

  afterAll(async () => {
    // Payload's destroy() leaves its connections open.
    for (const payload of open)
      await (payload.db as unknown as { pool: { end(): Promise<void> } }).pool.end();
    await as(
      null,
      async (client) => {
        await client.query(`DROP DATABASE IF EXISTS ${cms} WITH (FORCE)`);
        await client.query(`DROP DATABASE IF EXISTS ${other} WITH (FORCE)`);
        for (const role of [shop, cms, other]) await client.query(`DROP ROLE IF EXISTS ${role}`);
      },
      "postgres",
    );
  }, 60_000);

  it("every table is on one of the two lists", async () => {
    const { rows } = await as(shop, (client) =>
      client.query(
        `SELECT tablename AS t, has_table_privilege(format('public.%I', tablename), 'SELECT') AS ok
         FROM pg_tables WHERE schemaname = 'public'`,
      ),
    );
    const refused = rows.filter((row) => !row.ok).map((row) => row.t);
    expect(refused.sort()).toEqual([...REFUSED].sort());
    expect(rows.length - refused.length).toBe(READABLE_COUNT);
  });

  it("cannot read accounts or drafts, write, or make itself anything more", async () => {
    await as(shop, async (client) => {
      // The read-only setting is the second lock: with it off, the rights alone must refuse.
      await client.query("SET default_transaction_read_only = off");
      const closed = ["users", "users_sessions", "_posts_v_locales", "_pages_v_locales"];
      for (const sql of [
        ...[...closed, "payload_jobs"].map((table) => `SELECT * FROM ${table}`),
        "UPDATE pages SET slug = slug",
        "DELETE FROM posts",
        "INSERT INTO media DEFAULT VALUES",
        "TRUNCATE menus",
        "SELECT nextval('pages_id_seq')",
        "CREATE TABLE x (a int)",
        "CREATE TEMP TABLE x (a int)",
        "SELECT lo_create(0)",
        "SELECT lo_from_bytea(0, 'x')",
        `SET ROLE ${cms}`,
        `ALTER ROLE ${shop} CONNECTION LIMIT 50`,
      ])
        await expect(client.query(sql), sql).rejects.toThrow(/permission denied/);
    });
  });

  it("is read-only with a time limit, and stays out of the maintenance databases", async () => {
    const { rows } = await as(shop, (client) =>
      client.query(
        `SELECT current_setting('default_transaction_read_only') AS ro,
                current_setting('statement_timeout') AS timeout,
                (SELECT array_agg(datname::text) FROM pg_database
                 WHERE datallowconn AND has_database_privilege(datname, 'CONNECT')) AS dbs`,
      ),
    );
    expect(rows[0]).toMatchObject({ ro: "on", timeout: "5s" });
    // CI's own databases are open to everybody, unlike production's.
    expect(rows[0]!.dbs).toContain(cms);
    expect(rows[0]!.dbs).not.toContain("postgres");
    expect(rows[0]!.dbs).not.toContain("template1");
    const roles = await root(
      `SELECT rolname, rolconnlimit, rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication
         OR rolbypassrls AS more
       FROM pg_roles WHERE rolname IN ('${cms}', '${shop}') ORDER BY rolconnlimit`,
    );
    expect(roles.rows).toEqual([
      { rolname: shop, rolconnlimit: 8, more: false },
      { rolname: cms, rolconnlimit: 15, more: false },
    ]);
  });

  it("is enough for the shop's own readers", async () => {
    const payload = await payloadAs(shop);
    const { loadPageSnapshot } = await import("../src/lib/cms/page-snapshot.ts");
    const { pages, status } = await loadPageSnapshot(payload);
    expect(pages).toHaveLength(1);
    expect(Object.values(status)).toEqual(["published"]);
    const read = { overrideAccess: false, draft: false, locale: "all" } as const;
    await payload.find({ collection: "posts", depth: 2, pagination: false, ...read });
    await payload.find({ collection: "authors", depth: 1, pagination: false, ...read });
    await payload.findGlobal({ slug: "menus", depth: 0, ...read });
  }, 60_000);

  it("answers the questions deploy.sh asks (infra/scripts/cms-shop.sh)", async () => {
    const script = readFileSync(
      new URL("../../../infra/scripts/cms-shop.sh", import.meta.url),
      "utf8",
    );
    // Can the shop log in and read?
    await as(shop, (client) =>
      client.query(/-c "(select 1 from public\.[^"]+)"/.exec(script)![1]!),
    );
    // Which pages are not shown, and which must stay 404, while it cannot?
    const ask = async (after: string) => {
      const query = new RegExp(`${after} "(select coalesce\\([^"]+)"`).exec(script)![1]!;
      return Object.values((await root(query)).rows[0]!)[0];
    };
    const states = async () => [
      await ask('pages=\\$\\(cms_list "\\$1"'),
      await ask('list=\\$\\(cms_list "\\$1"'),
    ];
    const { slug, id } = (await root("SELECT id, slug FROM pages WHERE _status = 'published'"))
      .rows[0]!;
    expect(await states()).toEqual([`/${slug}`, ""]);
    await root(`UPDATE pages SET _status = 'draft' WHERE id = ${id}`);
    expect(await states()).toEqual(["none", slug]);
    await root(`UPDATE pages SET _status = 'published' WHERE id = ${id}`);
  });

  it("runs again without a change, and takes away what does not belong", async () => {
    await root(`GRANT SELECT ON users TO ${shop}; GRANT UPDATE (slug) ON pages TO ${shop};
      ALTER DEFAULT PRIVILEGES FOR ROLE ${cms} GRANT SELECT ON TABLES TO ${shop};
      ALTER ROLE ${shop} CREATEDB CONNECTION LIMIT 100`);
    await runSetup();
    await runSetup();
    const { rows } = await root(
      `SELECT has_table_privilege('${shop}', 'users', 'SELECT') AS users,
              has_column_privilege('${shop}', 'pages', 'slug', 'UPDATE') AS slug,
              has_table_privilege('${shop}', 'pages', 'SELECT') AS pages,
              (SELECT count(*)::int FROM pg_default_acl) AS defaults,
              (SELECT rolcreatedb OR rolconnlimit <> 8 FROM pg_roles
               WHERE rolname = '${shop}') AS more`,
    );
    expect(rows).toEqual([{ users: false, slug: false, pages: true, defaults: 0, more: false }]);
  });

  it("stops, and changes nothing, when something is wrong", async () => {
    const wrong: [prepare: string, undo: string, message: RegExp][] = [
      // Open to everybody: the closing check sees what the list does not name.
      [
        "GRANT SELECT ON users TO PUBLIC",
        "REVOKE SELECT ON users FROM PUBLIC",
        /more rights than it should: SELECT on public.users/,
      ],
      [
        `CREATE ROLE ${other}; GRANT ${other} TO ${shop}`,
        `DROP ROLE ${other}`,
        /must not be a member/,
      ],
      [
        `CREATE TABLE x586 (a int); ALTER TABLE x586 OWNER TO ${shop}`,
        "DROP TABLE x586",
        /owns a database object/,
      ],
      // Runs with its owner's rights, for everybody.
      [
        `CREATE FUNCTION f586() RETURNS bigint LANGUAGE sql SECURITY DEFINER
           AS 'SELECT count(*) FROM public.users'; ALTER FUNCTION f586() OWNER TO ${cms}`,
        "DROP FUNCTION f586()",
        /SECURITY DEFINER function (public\.)?f586\(\)/,
      ],
      ["ALTER TABLE posts RENAME TO posts2", "ALTER TABLE posts2 RENAME TO posts", /posts/],
    ];
    for (const [prepare, undo, message] of wrong) {
      await root(prepare);
      await expect(runSetup(), prepare).rejects.toThrow(message);
      await root(undo);
    }
    await expect(runSetup({ cms_role: "nobody" })).rejects.toThrow(/not the CMS database/);
    await expect(runSetup({ shop_role: "somebody" })).rejects.toThrow(/must be payload_shop/);
    for (const weak of ["short", "change-me".padEnd(40, "x")]) {
      const error = String(await runSetup({ shop_password: weak }).catch((e: Error) => e));
      expect(error).toMatch(/at least 32 random characters/);
      expect(error).not.toContain(weak);
    }
    await as(shop, (client) => client.query("SELECT 1 FROM pages"));
  });

  it("stops for a way into the shop's database, only warns for any other one", async () => {
    // The database itself is made and dropped outside the tests: a drop waits for a checkpoint.
    let name = other;
    const rename = async (to: string) => {
      await root(`ALTER DATABASE ${name} RENAME TO ${to}`, "postgres");
      name = to;
    };
    await root(`GRANT CONNECT, TEMPORARY ON DATABASE ${other} TO PUBLIC`, "postgres");
    try {
      await runSetup();
      expect(notices.join()).toContain(`can also connect to database ${other}`);
      await rename("medusa");
      await expect(runSetup()).rejects.toThrow(/TEMPORARY on database medusa/);
    } finally {
      if (name !== other) await rename(other);
      await root(`REVOKE ALL ON DATABASE ${other} FROM PUBLIC`, "postgres");
    }
  });

  it("takes a password with a quote in it", async () => {
    const before = words[shop]!;
    words[shop] = `${before}'x`;
    await runSetup();
    await as(shop, (client) => client.query("SELECT 1"));
    words[shop] = before;
    await runSetup();
  });

  it("an empty password closes the door", async () => {
    await runSetup({ shop_password: "" });
    await expect(as(shop, (client) => client.query("SELECT 1"))).rejects.toThrow(
      /not permitted to log in|password authentication failed/,
    );
    await runSetup();
    await as(shop, (client) => client.query("SELECT 1"));
  });
});
