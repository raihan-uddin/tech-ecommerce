import { deviceOf, whatHappened, type SignInRow } from "../sign-in-log";

const row = (patch: Partial<SignInRow>): SignInRow => ({
  id: "ssil_1",
  action: "auth.login",
  user_id: "user_1",
  detail: null,
  ip: null,
  user_agent: null,
  created_at: "2026-12-24T06:00:00.000Z",
  ...patch,
});
const en = (patch: Partial<SignInRow>) => {
  const { title, detail } = whatHappened(row(patch));
  return [title.en, detail?.en ?? null];
};

describe("sign-in log (issue 1922)", () => {
  it("says what happened in words", () => {
    expect(en({})).toEqual(["Signed in", null]);
    expect(en({ detail: "two_factor" })).toEqual(["Signed in", "With a two-factor code"]);
    // The password alone is no sign-in yet.
    expect(en({ detail: "two_factor_pending" })[0]).toBe("Password accepted");
    expect(en({ detail: "switched_off" })).toEqual(["No access", "This account is switched off"]);
    expect(en({ action: "auth.login_failed", detail: "wrong_password" })[1]).toBe("Wrong password");
    expect(en({ action: "auth.lockout", detail: "account" })[1]).toContain("everywhere");
    expect(en({ action: "auth.entries_left_out", detail: "no_staff_user 12" })[1]).toBe(
      "12 more tries without a staff account in that hour were not written down",
    );
    expect(en({ action: "auth.something_new" })).toEqual(["auth.something_new", null]);
  });

  it("without a staff account: no word about the password typed, and never 'Signed in'", () => {
    expect(en({ action: "auth.login_failed", detail: "wrong_password", user_id: null })).toEqual([
      "Sign-in failed",
      null,
    ]);
    expect(en({ user_id: null })[0]).toBe("No access");
  });

  it("names the browser and system", () => {
    const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0";
    expect(deviceOf(`Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`)).toBe(
      "Chrome, Android",
    );
    expect(
      deviceOf(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/131.0`),
    ).toBe("Edge, Windows");
    expect(
      deviceOf(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Safari, iOS");
    expect(deviceOf("curl/8.5.0")).toBeNull();
    expect(deviceOf(null)).toBeNull();
  });
});
