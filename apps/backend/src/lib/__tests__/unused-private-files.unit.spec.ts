import { unusedPrivateFiles } from "../unused-private-files";

const now = new Date("2026-12-25T10:00:00Z");
const old = new Date("2026-12-01T10:00:00Z");
const file = (name: string, LastModified = old) => ({
  Key: `private/${name}`,
  Size: 10,
  LastModified,
});

it("lists only old files that no record uses, over all pages, and sends nothing but list requests", async () => {
  const pages: Record<string, object> = {
    "private/contact-ticket-": {
      Contents: [file("contact-ticket-used.png"), file("contact-ticket-left.png")],
      IsTruncated: true,
      NextContinuationToken: "2",
    },
    "private/contact-ticket-2": {
      Contents: [
        file("contact-ticket-waiting.png"),
        file("contact-ticket-new.png", new Date("2026-12-25T09:00:00Z")),
      ],
    },
    "private/builder-quotation-": { Contents: [file("builder-quotation-left.pdf")] },
  };
  const asked: string[] = [];
  const send = async (command: { constructor: { name: string }; input: object }) => {
    const input = command.input as { Bucket: string; Prefix: string; ContinuationToken?: string };
    asked.push(`${command.constructor.name} ${input.Bucket}`);
    return pages[input.Prefix + (input.ContinuationToken ?? "")];
  };
  const raw = async () => ({
    rows: [
      { key: "private/contact-ticket-used.png" },
      { key: "private/contact-ticket-waiting.png" },
    ],
  });

  const found = await unusedPrivateFiles(
    { client: { send } as never, bucket: "shop-private" },
    { raw },
    now,
  );
  expect(found.checked).toBe(5);
  expect(found.unused.map((f) => f.key)).toEqual([
    "private/contact-ticket-left.png",
    "private/builder-quotation-left.pdf",
  ]);
  expect(asked).toEqual(Array(3).fill("ListObjectsV2Command shop-private"));
});
