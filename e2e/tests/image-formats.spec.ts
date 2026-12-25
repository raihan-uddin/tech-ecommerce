import { expect, test } from "@playwright/test";

// Issue 22: the image optimiser answers from a fixed list of widths, in WebP; an installation
// started with IMAGE_AVIF=on also answers AVIF to a browser that asks for it. Run with the same
// IMAGE_AVIF as the storefront under test. The source is the generated apple-touch icon: a PNG
// every client has (the mock's product photos are SVGs, which are never optimised).
test.skip(!process.env.E2E_BASE_URL, "needs E2E_BASE_URL");

const AVIF_ON = process.env.IMAGE_AVIF === "on";

const image = (width: number) => `/_next/image?url=%2Fen%2Fapple-icon&w=${width}&q=75`;

test(`image optimiser: ${AVIF_ON ? "AVIF when accepted" : "WebP even when AVIF is accepted (switch off)"}, WebP otherwise, one copy per Accept`, async ({
  request,
}) => {
  const avif = await request.get(image(128), {
    headers: { accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8" },
  });
  expect(avif.status()).toBe(200);
  expect(avif.headers()["content-type"]).toBe(AVIF_ON ? "image/avif" : "image/webp");
  // The edge and the browser must keep the formats apart.
  expect(avif.headers()["vary"]).toMatch(/accept/i);

  const webp = await request.get(image(128), { headers: { accept: "image/webp,*/*" } });
  expect(webp.headers()["content-type"]).toBe("image/webp");

  const neither = await request.get(image(128), { headers: { accept: "image/png" } });
  expect(neither.headers()["content-type"]).toBe("image/png");
});

test("image optimiser: only the listed widths and quality", async ({ request }) => {
  const headers = { accept: "image/avif" };
  // 3840 is in every srcset the shop has ever sent: it must keep answering.
  for (const width of [2048, 3840]) {
    expect((await request.get(image(width), { headers })).status(), `w=${width}`).toBe(200);
  }
  for (const width of [100, 5000]) {
    expect((await request.get(image(width), { headers })).status(), `w=${width}`).toBe(400);
  }
  const quality = await request.get(image(128).replace("q=75", "q=100"), { headers });
  expect(quality.status()).toBe(400);
});
