type Api = {
  post: (path: string, body: object, config?: object) => Promise<{ data: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/** Test-only password, built at run time. */
export const CUSTOMER_PASSWORD = ["test", "customer", "371"].join("-");

let phoneSeq = 0;

/** A new signed-in phonepass customer: their id and the headers of their requests. */
export async function newCustomer(api: Api, store: Record<string, string>, email: string) {
  const phone = `0171${String(3000000 + ++phoneSeq)}`;
  const { data: reg } = await api.post("/auth/customer/phonepass/register", {
    phone,
    password: CUSTOMER_PASSWORD,
  });
  const { data: made } = await api.post(
    "/store/customers",
    { email },
    { headers: { ...store, authorization: `Bearer ${reg.token as string}` } },
  );
  const { data } = await api.post("/auth/customer/phonepass", {
    identifier: phone,
    password: CUSTOMER_PASSWORD,
  });
  return {
    id: made.customer.id as string,
    headers: { ...store, authorization: `Bearer ${data.token as string}` },
  };
}
