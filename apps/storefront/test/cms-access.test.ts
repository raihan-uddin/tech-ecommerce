import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MIN_PASSWORD, Users } from "../src/payload/collections/users.ts";
import {
  CMS_ROLES,
  can,
  contentPublish,
  contentView,
  contentWrite,
  manageStaff,
  readPublished,
  roleFieldUpdate,
  selfOrManager,
} from "../src/payload/access.ts";
import {
  cmsAdminEnabled,
  cmsRunsJobs,
  cmsAdminRequest,
  cmsConfigProblem,
  cmsContainerPath,
  cmsEnabled,
  cmsStorageProblem,
} from "../src/payload/enabled.ts";

// CMS access from the shared role matrix (issue 1303, ADR 0003 decision 7).
type Args = Parameters<typeof contentWrite>[0];
const as = (role: string | null, data?: Record<string, unknown>) =>
  ({ req: { user: role ? { id: 7, role } : null }, data }) as unknown as Args;

describe("CMS roles", () => {
  it("lets in the roles that can see content, not the switched-off developer account", () => {
    expect([...CMS_ROLES].sort()).toEqual(
      ["content_seo", "manager", "owner", "support_readonly", "writer"].sort(),
    );
  });

  it("reads permissions from the matrix and refuses unknown roles", () => {
    expect(can({ role: "writer" }, "content.edit")).toBe(true);
    expect(can({ role: "writer" }, "content.publish")).toBe(false);
    expect(can({ role: "toString" }, "content.view")).toBe(false);
    expect(can({ role: "nobody" }, "content.view")).toBe(false);
    expect(can(null, "content.view")).toBe(false);
  });
});

describe("articles", () => {
  it("shows drafts to staff and only published documents to everyone else", () => {
    expect(readPublished(as("writer"))).toBe(true);
    expect(readPublished(as("support_readonly"))).toBe(true);
    expect(readPublished(as(null))).toEqual({ _status: { equals: "published" } });
    expect(readPublished(as("order_manager"))).toEqual({ _status: { equals: "published" } });
    expect(contentView(as(null))).toBe(false);
  });

  it("lets a writer save drafts but not publish", () => {
    expect(contentWrite(as("writer", { _status: "draft" }))).toBe(true);
    expect(contentWrite(as("writer", {}))).toBe(true);
    expect(contentWrite(as("writer", { _status: "published" }))).toBe(false);
  });

  it("lets Content & SEO, the manager and the owner publish", () => {
    for (const role of ["content_seo", "manager", "owner"])
      expect([role, contentWrite(as(role, { _status: "published" }))]).toEqual([role, true]);
  });

  it("keeps read-only and non-content roles out of writing", () => {
    for (const role of ["support_readonly", "sales_showroom", null])
      expect([role, contentWrite(as(role, { _status: "draft" }))]).toEqual([role, false]);
  });

  it("treats deleting, and changing live authors and images, as publishing", () => {
    expect(contentPublish(as("writer"))).toBe(false);
    expect(contentPublish(as("content_seo"))).toBe(true);
  });
});

describe("staff accounts", () => {
  it("the account collection uses these rules; only the owner unlocks", () => {
    expect(Users.access).toMatchObject({
      read: selfOrManager,
      create: manageStaff,
      update: selfOrManager,
      delete: manageStaff,
      unlock: manageStaff,
    });
    expect(MIN_PASSWORD).toBeGreaterThanOrEqual(12);
  });

  it("only staff.manage (the owner) creates, deletes and changes roles", () => {
    expect(manageStaff(as("owner"))).toBe(true);
    expect(manageStaff(as("manager"))).toBe(false);
    expect(manageStaff(as("content_seo"))).toBe(false);
    const field = (role: string) =>
      roleFieldUpdate(as(role) as unknown as Parameters<typeof roleFieldUpdate>[0]);
    expect(field("owner")).toBe(true);
    expect(field("writer")).toBe(false);
  });

  it("lets everyone else see and edit only their own account", () => {
    expect(selfOrManager(as("owner"))).toBe(true);
    expect(selfOrManager(as("writer"))).toEqual({ id: { equals: 7 } });
    expect(selfOrManager(as(null))).toBe(false);
  });
});

const domains = ["shop.example"];
const good = {
  NODE_ENV: "production",
  PAYLOAD_ENABLED: "on",
  PAYLOAD_SECRET: "a".repeat(64),
  PAYLOAD_DATABASE_URL: "postgres://payload@postgres/payload",
  PAYLOAD_SERVER_URL: "https://admin.shop.example",
};

describe("CMS switches (fail closed)", () => {
  it("is on only with PAYLOAD_ENABLED=on and good settings", () => {
    expect(cmsEnabled(good, domains)).toBe(true);
    expect(cmsEnabled({ ...good, PAYLOAD_ENABLED: "" }, domains)).toBe(false);
    expect(cmsEnabled({ ...good, PAYLOAD_ENABLED: "true" }, domains)).toBe(false);
  });

  it("refuses a weak or placeholder secret, a missing database or a wrong server URL", () => {
    const bad = (over: Record<string, string>) => cmsConfigProblem({ ...good, ...over }, domains);
    expect(bad({})).toBeNull();
    expect(bad({ PAYLOAD_SECRET: "short" })).toMatch(/PAYLOAD_SECRET/);
    expect(bad({ PAYLOAD_SECRET: `change-me-${"x".repeat(40)}` })).toMatch(/PAYLOAD_SECRET/);
    expect(bad({ PAYLOAD_DATABASE_URL: "" })).toMatch(/DATABASE/);
    for (const url of [
      "",
      "http://admin.shop.example",
      "https://cms.shop.example",
      "https://admin.other.example",
      "https://admin.shop.example/",
    ])
      expect([url, bad({ PAYLOAD_SERVER_URL: url })]).toEqual([
        url,
        expect.stringMatching(/SERVER_URL/),
      ]);
    expect(cmsEnabled({ ...good, PAYLOAD_SECRET: "short" }, domains)).toBe(false);
  });

  it("accepts the admin host of a client domain's subdomain (staging), nothing looser", () => {
    const url = (u: string) => cmsConfigProblem({ ...good, PAYLOAD_SERVER_URL: u }, domains);
    expect(url("https://admin.staging.shop.example")).toBeNull();
    expect(url("https://admin.shop.example.evil.example")).not.toBeNull();
    expect(url("https://admin.evilshop.example")).not.toBeNull();
    expect(url("https://staging.shop.example")).not.toBeNull();
    expect(url("https://admin.shop.example:8443")).not.toBeNull();
  });

  it("allows an empty or localhost server URL in development only", () => {
    const dev = { ...good, NODE_ENV: "development" };
    expect(cmsConfigProblem({ ...dev, PAYLOAD_SERVER_URL: "" }, domains)).toBeNull();
    expect(
      cmsConfigProblem({ ...dev, PAYLOAD_SERVER_URL: "http://localhost:3000" }, domains),
    ).toBeNull();
    expect(
      cmsConfigProblem({ ...dev, PAYLOAD_SERVER_URL: "https://x.example" }, domains),
    ).not.toBeNull();
  });

  it("serves the admin only in the CMS container (PAYLOAD_ADMIN=on)", () => {
    expect(cmsAdminEnabled(good, domains)).toBe(false);
    expect(cmsAdminEnabled({ ...good, PAYLOAD_ADMIN: "on" }, domains)).toBe(true);
  });
});

describe("cmsStorageProblem", () => {
  const all = {
    PAYLOAD_S3_ENDPOINT: "https://r2.example.test",
    PAYLOAD_S3_BUCKET: "b",
    PAYLOAD_S3_ACCESS_KEY_ID: "k",
    PAYLOAD_S3_SECRET_ACCESS_KEY: "s",
    PAYLOAD_S3_FILE_URL: "https://cms-media.example.test",
  };

  it("names the missing settings and what happens to new images", () => {
    expect(cmsStorageProblem(all, true)).toBeNull();
    // Compose passes an unset value as an empty string.
    expect(cmsStorageProblem({ ...all, PAYLOAD_S3_BUCKET: "" }, true)).toMatch(
      /LOST at the next deploy\. Not set: PAYLOAD_S3_BUCKET$/,
    );
    expect(cmsStorageProblem({}, true)).toMatch(/LOST.*PAYLOAD_S3_ENDPOINT, .*_FILE_URL$/);
    expect(cmsStorageProblem({ ...all, PAYLOAD_S3_FILE_URL: "" }, true)).toMatch(/do not show/);
  });

  it("allows the local disk in development, but not half the settings", () => {
    expect(cmsStorageProblem({}, false)).toBeNull();
    expect(cmsStorageProblem({ PAYLOAD_S3_BUCKET: "b" }, false)).toMatch(/LOST/);
  });
});

describe("cmsAdminRequest", () => {
  const admin = { ...good, PAYLOAD_ADMIN: "on" };
  const req = (h: Record<string, string>) => new Headers(h);

  it("serves the CMS host only", () => {
    expect(cmsAdminRequest(req({ host: "admin.shop.example" }), admin, domains)).toBe(true);
    expect(cmsAdminRequest(req({ host: "ADMIN.shop.example" }), admin, domains)).toBe(true);
    expect(cmsAdminRequest(req({ host: "shop.example" }), admin, domains)).toBe(false);
    expect(cmsAdminRequest(req({ host: "localhost:3000" }), admin, domains)).toBe(false);
    expect(cmsAdminRequest(req({}), admin, domains)).toBe(false);
  });

  it("refuses a server action Next forwarded from another page", () => {
    const forwarded = req({ host: "admin.shop.example", "x-action-forwarded": "1" });
    expect(cmsAdminRequest(forwarded, admin, domains)).toBe(false);
  });

  it("refuses everything in the shop container or with bad settings", () => {
    const host = req({ host: "admin.shop.example" });
    expect(cmsAdminRequest(host, good, domains)).toBe(false);
    expect(cmsAdminRequest(host, { ...admin, PAYLOAD_SECRET: "x" }, domains)).toBe(false);
  });

  it("allows localhost in development", () => {
    const dev = { ...admin, NODE_ENV: "development", PAYLOAD_SERVER_URL: "" };
    expect(cmsAdminRequest(req({ host: "localhost:3000" }), dev, domains)).toBe(true);
    expect(cmsAdminRequest(req({ host: "127.0.0.1:3532" }), dev, domains)).toBe(true);
    expect(cmsAdminRequest(req({ host: "shop.example" }), dev, domains)).toBe(false);
  });
});

describe("cmsContainerPath", () => {
  it("lets the CMS container answer /cms* and its healthcheck only", () => {
    for (const p of ["/cms", "/cms/", "/cms/login", "/cms/api/users/me", "/api/health"])
      expect([p, cmsContainerPath(p)]).toEqual([p, true]);
    for (const p of [
      "/",
      "/cmsx",
      "/cctv-camera",
      "/bn",
      "/api/cart/summary",
      "/robots.txt",
      "/api/revalidate",
      "/checkout",
    ])
      expect([p, cmsContainerPath(p)]).toEqual([p, false]);
  });
});

describe("the CMS's queued jobs", () => {
  it("run in the CMS container only, and not while a database upgrade keeps the shop closed", () => {
    expect(cmsRunsJobs({ PAYLOAD_ADMIN: "on" })).toBe(true);
    expect(cmsRunsJobs({ PAYLOAD_ADMIN: "on", PAYLOAD_JOBS: "on" })).toBe(true);
    expect(cmsRunsJobs({ PAYLOAD_ADMIN: "on", PAYLOAD_JOBS: "off" })).toBe(false);
    expect(cmsRunsJobs({})).toBe(false);
  });

  it("every queue is behind that switch", () => {
    const config = readFileSync(new URL("../src/payload.config.ts", import.meta.url), "utf8");
    expect(config).toMatch(/autoRun: cmsRunsJobs\(env\)\s+\? \["default", IMAGE_QUEUE\]\.map/);
    expect(config.match(/cron:/g)).toHaveLength(1);
  });
});
