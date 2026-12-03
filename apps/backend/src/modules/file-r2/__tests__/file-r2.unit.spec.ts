import R2FileProviderService, { PRIVATE_PREFIX, type R2FileOptions } from "../service";

const bucket = (name: string) => ({
  endpoint: "https://r2.example",
  bucket: name,
  access_key_id: "id",
  secret_access_key: "secret",
});
const options: R2FileOptions = {
  public: { ...bucket("shop-media"), file_url: "https://media.example" },
  private: bucket("shop-private"),
};

function setup(opts = options) {
  const made: Record<string, unknown>[] = [];
  const fake = (name: string) => ({
    upload: jest.fn(async () => ({ url: `${name}-url`, key: `${name}-key` })),
    delete: jest.fn(async () => undefined),
    getPresignedDownloadUrl: jest.fn(async () => `${name}-presigned`),
    getPresignedUploadUrl: jest.fn(async () => ({ url: `${name}-up`, key: "k" })),
    getUploadStream: jest.fn(),
    getDownloadStream: jest.fn(),
    getAsBuffer: jest.fn(),
  });
  const pub = fake("public");
  const priv = fake("private");
  const service = new R2FileProviderService({ logger: console as never }, opts, (o) => {
    made.push(o);
    return (o.prefix === PRIVATE_PREFIX ? priv : pub) as never;
  });
  return { service, pub, priv, made };
}

describe("R2 file provider (#22)", () => {
  it("private bucket: prefix, no public URL, short presigned URLs, no ACL headers", () => {
    const { made } = setup();
    expect(made).toEqual([
      { ...options.public, acl: false },
      {
        ...options.private,
        file_url: "r2-private://shop-private",
        prefix: "private/",
        acl: false,
        download_file_duration: 300,
      },
    ]);
  });

  it("routes by access on upload and by key prefix afterwards", async () => {
    const { service, pub, priv } = setup();
    await service.upload({
      filename: "a.csv",
      mimeType: "text/csv",
      content: "",
      access: "private",
    });
    await service.upload({
      filename: "a.jpg",
      mimeType: "image/jpeg",
      content: "",
      access: "public",
    });
    expect(priv.upload).toHaveBeenCalledTimes(1);
    expect(pub.upload).toHaveBeenCalledTimes(1);

    expect(await service.getPresignedDownloadUrl({ fileKey: "private/export-1.csv" })).toBe(
      "private-presigned",
    );
    expect(await service.getPresignedDownloadUrl({ fileKey: "products/cam.jpg" })).toBe(
      "public-presigned",
    );
    await service.delete([{ fileKey: "private/x.csv" }, { fileKey: "products/y.jpg" }]);
    expect(priv.delete).toHaveBeenCalledWith([{ fileKey: "private/x.csv" }]);
    expect(pub.delete).toHaveBeenCalledWith([{ fileKey: "products/y.jpg" }]);
  });

  it("export files go to the private bucket even without access: private", async () => {
    const { service, pub, priv } = setup();
    // Medusa's export steps: getUploadStream({filename, mimeType}) with no access.
    for (const name of [
      "1733-customer-exports.csv",
      "1733-order-exports.csv",
      "1733-product-exports.csv",
      "1733-inventory-item-exports.csv",
    ]) {
      await service.getUploadStream({ filename: name, mimeType: "text/csv" } as never);
    }
    await service.upload({ filename: "1-order-exports.csv", mimeType: "text/csv", content: "" });
    await service.getPresignedUploadUrl({ filename: "2-customer-exports.csv", access: "public" });
    expect(priv.getUploadStream).toHaveBeenCalledTimes(4);
    expect(priv.upload).toHaveBeenCalledTimes(1);
    expect(priv.getPresignedUploadUrl).toHaveBeenCalledTimes(1);
    expect(pub.getUploadStream).not.toHaveBeenCalled();

    await service.upload({
      filename: "camera-exports-guide.jpg",
      mimeType: "image/jpeg",
      content: "",
    });
    expect(pub.upload).toHaveBeenCalledTimes(1);
  });

  it("public uploads keep only the base name, so no public key starts with private/ (B1)", async () => {
    const { service, pub, priv } = setup();
    for (const filename of [
      "private/a.png",
      "x/private/a.png",
      "private\\a.png",
      "x\\private\\a.png",
    ]) {
      await service.upload({ filename, mimeType: "image/png", content: "", access: "public" });
      await service.getUploadStream({ filename, mimeType: "image/png" } as never);
      await service.getPresignedUploadUrl({ filename, mimeType: "image/png", access: "public" });
    }
    const names = [
      ...pub.upload.mock.calls,
      ...pub.getUploadStream.mock.calls,
      ...pub.getPresignedUploadUrl.mock.calls,
    ].map((c) => (c as unknown as [{ filename: string }])[0].filename);
    expect(names).toEqual(Array(12).fill("a.png"));
    expect(priv.upload).not.toHaveBeenCalled();
  });

  it("product import chunks (<key>.json) go to the private bucket", async () => {
    const { service, pub, priv } = setup();
    await service.upload({
      filename: "private/products-01JABC.csv.json",
      mimeType: "application/json",
      content: "{}",
    });
    expect(priv.upload).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "products-01JABC.csv.json" }),
    );
    expect(pub.upload).not.toHaveBeenCalled();
  });

  it("refuses a missing private bucket or the same bucket for both", () => {
    expect(() =>
      R2FileProviderService.validateOptions({ public: options.public } as never),
    ).toThrow(/both a public and a private bucket/);
    expect(() =>
      R2FileProviderService.validateOptions({
        ...options,
        private: bucket("shop-media"),
      } as never),
    ).toThrow(/must not be the public bucket/);
  });
});
