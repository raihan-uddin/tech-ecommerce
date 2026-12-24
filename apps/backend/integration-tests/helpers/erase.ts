import { EMAIL_BEING_SENT } from "../../src/lib/personal-data";

type Answer = { status: number; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Api = { post: (path: string, body: object, config: object) => Promise<Answer> };

/**
 * POST /admin/customers/:id/erase as the Owner does it: while an email to the customer is still
 * going out (right after a cancel, for example) the erase is refused, so it is tried again.
 */
export async function eraseCustomer(
  api: Api,
  id: string,
  headers: Record<string, string>,
  more: object = {},
): Promise<Answer> {
  for (let waited = 0; ; waited += 500) {
    const res = await api.post(
      `/admin/customers/${id}/erase`,
      { confirm: "ERASE", ...more },
      { headers, validateStatus: () => true },
    );
    if (res.data?.message !== EMAIL_BEING_SENT || waited >= 90_000) return res;
    await new Promise((r) => setTimeout(r, 500));
  }
}
