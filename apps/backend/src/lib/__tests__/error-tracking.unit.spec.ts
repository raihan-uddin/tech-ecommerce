import { readFileSync } from "node:fs";
import { join } from "node:path";
import { logger } from "@medusajs/framework/logger";
import { register } from "../../../instrumentation";
import { buildEvent, scrub } from "../error-tracking";

const DSN = "https://publickey@errors.test/42";

describe("error tracking (backend copy)", () => {
  afterEach(() => {
    delete process.env.SENTRY_DSN;
    jest.restoreAllMocks();
  });

  it("is the same file as the storefront's (tested in full there)", () => {
    const storefront = join(__dirname, "../../../../storefront/src/lib/error-tracking.ts");
    const ours = readFileSync(join(__dirname, "../error-tracking.ts"), "utf8");
    expect(ours).toBe(readFileSync(storefront, "utf8"));
  });

  it("scrubs emails and phone numbers; the event has no request or user data", () => {
    expect(scrub("rahim@mail.test 01712-345678")).toBe("[email] [number]");
    const event = buildEvent(new Error("Customer rahim@mail.test not found"), { app: "backend" });
    expect(JSON.stringify(event)).not.toContain("rahim@mail.test");
    expect(event).not.toHaveProperty("request");
    expect(event).not.toHaveProperty("user");
  });

  it("register(): an error-level log line is reported and still logged", async () => {
    const logged = jest.spyOn(logger, "error").mockImplementation(() => undefined);
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    register();

    logger.error("not reported: no DSN");
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.SENTRY_DSN = DSN;
    logger.error("Error 500 at /store/carts", new Error("Mail to rahim@mail.test failed"));
    await new Promise((resolve) => setImmediate(resolve));

    expect(logged).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://errors.test/api/42/envelope/");
    const event = JSON.parse(String(init.body).split("\n")[2] ?? "");
    expect(event.exception.values[0].value).toBe("Mail to [email] failed");
    expect(event.tags).toMatchObject({ app: "backend" });
  });
});
