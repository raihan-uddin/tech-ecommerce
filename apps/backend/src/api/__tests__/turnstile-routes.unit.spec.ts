import config, {
  customerOnly,
  turnstile,
  turnstileAcceptsReuse,
  turnstileGrantsReuse,
} from "../middlewares";

// Issue 34: exactly these routes carry the Turnstile guard, and only the Request a product +
// "also notify me" pair shares a token.

type Route = { matcher: string; methods?: string[]; middlewares?: unknown[] };
const routes = (config as unknown as { routes: Route[] }).routes;
const guards = [turnstile, turnstileGrantsReuse, turnstileAcceptsReuse];

const guarded = routes
  .filter((r) => r.middlewares?.some((m) => guards.includes(m as never)))
  .map((r) => {
    const g = r.middlewares!.find((m) => guards.includes(m as never));
    const kind = g === turnstile ? "plain" : g === turnstileGrantsReuse ? "grants" : "accepts";
    return `${r.methods?.join(",")} ${r.matcher} ${kind}`;
  });

describe("Turnstile routes (issue 34)", () => {
  it("guards exactly the public forms that send or create something", () => {
    expect(guarded.sort()).toEqual(
      [
        "POST /store/contact plain",
        "POST /store/builder/leads plain",
        "POST /store/demand/alerts accepts",
        "POST /store/demand/price-alerts plain",
        "POST /store/demand/requests grants",
        "POST /store/orders/lookup plain",
        "POST /auth/customer/phonepass/register plain",
        "POST /auth/customer/phonepass/reset-password plain",
        "POST /store/products/:id/reviews plain",
        "POST /store/products/:id/questions plain",
      ].sort(),
    );
  });

  it("checks the session before Turnstile on reviews and questions", () => {
    for (const matcher of ["/store/products/:id/reviews", "/store/products/:id/questions"]) {
      const mw = routes.find(
        (r) => r.matcher === matcher && r.methods?.includes("POST"),
      )!.middlewares!;
      expect(mw.indexOf(customerOnly)).toBeGreaterThanOrEqual(0);
      expect(mw.indexOf(customerOnly)).toBeLessThan(mw.indexOf(turnstile));
    }
  });
});
