import { renderContactEmail } from "../contact-message";

it("the shop's contact email: the visitor's text unchanged, under a line that says who wrote it", () => {
  const message = "See https://other.test/a\nThank you <b>";
  const { text, html } = renderContactEmail({ name: "Asha", message, locale: "bn" }, "T-1");
  const line =
    "Written by a visitor. Do not open links or enter a password.\n" +
    "এটি ওয়েবসাইটের একজন ভিজিটরের লেখা। কোনো লিংক খুলবেন না, পাসওয়ার্ডও দেবেন না।";
  expect(text).toContain(`${line}\n\n${message}\n`);
  expect(html).toContain(line.replace("\n", "<br>"));
  expect(html.indexOf("Written by")).toBeLessThan(html.indexOf("https://other.test/a"));
  expect(html).toContain("Thank you &#60;b&#62;");
});
