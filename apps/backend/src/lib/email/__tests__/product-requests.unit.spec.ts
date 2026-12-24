import { renderProductRequests } from "../templates";

// The staff email about new product requests (issue 1831).
const store = { name: "Shop", url: "https://shop.test", hotline: null, address: null, hours: null };
const product = { title: "Camera <4MP>", quantity: 2 };

it("names the products and how many more there are, with a link to the admin", () => {
  const mail = renderProductRequests({
    store,
    count: 12,
    products: Array.from({ length: 10 }, () => product),
    url: "https://admin.shop.test/app/demand",
  });
  expect(mail.subject).toBe("12 new product requests");
  expect(mail.text).toContain("Camera <4MP>: Quantity: 2");
  expect(mail.text).toContain("and 2 more");
  expect(mail.text).toContain("https://admin.shop.test/app/demand");
  expect(mail.html).not.toContain("<4MP>");
});

it("one request, no admin address known: singular and no link", () => {
  const mail = renderProductRequests({ store, count: 1, products: [product], url: null });
  expect(mail.subject).toBe("New product request");
  expect(mail.text).not.toContain("more");
  expect(mail.html).not.toContain("<a ");
});
