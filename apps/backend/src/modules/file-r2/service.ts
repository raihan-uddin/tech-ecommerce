import path from "node:path";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { Logger } from "@medusajs/framework/types";
import { AbstractFileProviderService } from "@medusajs/framework/utils";
import S3Provider from "@medusajs/medusa/file-s3";

/**
 * File provider for Cloudflare R2 (#22). R2 has no per-object ACLs, so private files (exports)
 * go to a **separate private bucket**, read only through short-lived presigned URLs; public
 * media stays in the public bucket served from `media.<domain>`.
 *
 * Routing: uploads with `access: "private"` go to the private bucket under the key prefix
 * `private/`; every other call on a `private/…` key goes to the private bucket too.
 *
 * Deleting a file of a contact ticket, a quotation or an order export throws when it did not work, because the shop
 * then tries again (lib/private-files.ts); a file that is gone counts as deleted. For every other
 * file Medusa's S3 provider only logs it: a product import deletes its CSV after the products are
 * saved, and must not be reported as failed for that.
 */

type S3Options = {
  endpoint: string;
  region?: string;
  bucket: string;
  access_key_id: string;
  secret_access_key: string;
  file_url: string;
  prefix?: string;
  download_file_duration?: number;
  acl?: false;
};

export type R2FileOptions = {
  public: Omit<S3Options, "prefix" | "acl">;
  private: Omit<S3Options, "prefix" | "acl" | "file_url">;
  /** Presigned download lifetime for private files, seconds (default 300). */
  private_url_seconds?: number;
};

export const PRIVATE_PREFIX = "private/";

/**
 * A file of a contact ticket or a quotation, or the file of the order list's Export button
 * (`private/` on R2, `private-` on a local disk).
 */
export const CUSTOMER_FILE =
  /^private[/-][^/]*((contact-ticket|builder-quotation)-|\d{13}-order-exports)/;

/** The longest one customer file may take to delete, the client's own retries included. */
const DELETE_MS = 10_000;

/**
 * Medusa's export steps (customers, orders, products, inventory) upload without `access`, so an
 * export would land in the public bucket. Any file named like an export (`…-exports.csv`) is
 * private, whatever `access` says.
 */
export const EXPORT_FILE = /-exports\.[a-z0-9]+$/i;

/** Product import chunks: Medusa writes the parsed CSV as `<key>.json` without `access`. */
const IMPORT_CHUNK = (f: { filename?: string; mimeType?: string }) =>
  f.mimeType === "application/json" && /\.json$/i.test(f.filename ?? "");

export function isPrivateUpload(file: {
  filename?: string;
  mimeType?: string;
  access?: string;
}): boolean {
  return file.access === "private" || EXPORT_FILE.test(file.filename ?? "") || IMPORT_CHUNK(file);
}

/**
 * The S3 provider keeps a filename's directory in the key, so a public upload named
 * `private/a.png` would get a `private/…` key in the public bucket and then be routed to the
 * private one. Only the base name is used; the private bucket adds its own `private/` prefix.
 */
function baseName<T extends { filename: string }>(file: T): T {
  // file-s3 turns "\\" into "/", so treat backslashes as separators too.
  return { ...file, filename: path.posix.basename(file.filename.replace(/\\/g, "/")) };
}

type PresignedUpload = {
  filename: string;
  mimeType?: string;
  access?: "public" | "private";
  expiresIn?: number;
};
type FileService = InstanceType<typeof AbstractFileProviderService> & {
  getPresignedUploadUrl(file: PresignedUpload): Promise<{ url: string; key: string }>;
};
type S3Ctor = new (deps: { logger: Logger }, options: S3Options) => FileService;
const S3FileService = (S3Provider as unknown as { services: S3Ctor[] }).services[0]!;

type Upload = Parameters<FileService["upload"]>[0];
type Key = { fileKey: string };

class R2FileProviderService extends AbstractFileProviderService {
  static identifier = "r2";
  protected public_: FileService;
  protected private_: FileService;
  protected privateBucket_: { client: S3Client; name: string };
  protected deleteMs_: number;

  constructor(
    deps: { logger: Logger },
    options: R2FileOptions,
    make: (o: S3Options) => FileService = (o) => new S3FileService(deps, o),
    deleteMs = DELETE_MS,
  ) {
    super();
    // R2 rejects ACL headers: omit them (acl: false).
    this.public_ = make({ ...options.public, acl: false });
    this.private_ = make({
      ...options.private,
      // Never a public address: private files are reached only by presigned URL.
      file_url: `r2-private://${options.private.bucket}`,
      prefix: PRIVATE_PREFIX,
      acl: false,
      download_file_duration: options.private_url_seconds ?? 300,
    });
    const { endpoint, region, bucket, access_key_id, secret_access_key } = options.private;
    this.privateBucket_ = {
      name: bucket,
      client: new S3Client({
        endpoint,
        region: region ?? "auto",
        credentials: { accessKeyId: access_key_id, secretAccessKey: secret_access_key },
      }),
    };
    this.deleteMs_ = deleteMs;
  }

  protected async deleteCustomerFile(key: string) {
    const { client, name } = this.privateBucket_;
    try {
      await client.send(new DeleteObjectCommand({ Bucket: name, Key: key }), {
        abortSignal: AbortSignal.timeout(this.deleteMs_),
      });
    } catch (err) {
      if ((err as Error).name !== "NoSuchKey") throw err;
    }
  }

  static validateOptions(options: Record<string, unknown>) {
    const o = options as Partial<R2FileOptions>;
    if (!o.public?.bucket || !o.private?.bucket) {
      throw new Error("file-r2: both a public and a private bucket are required");
    }
    if (o.public.bucket === o.private.bucket) {
      throw new Error("file-r2: the private bucket must not be the public bucket");
    }
  }

  protected for(key: string): FileService {
    return key.startsWith(PRIVATE_PREFIX) ? this.private_ : this.public_;
  }

  upload(file: Upload) {
    return (isPrivateUpload(file) ? this.private_ : this.public_).upload(baseName(file));
  }

  async delete(files: Key | Key[]) {
    const list = Array.isArray(files) ? files : [files];
    const priv = list.filter((f) => f.fileKey.startsWith(PRIVATE_PREFIX));
    const pub = list.filter((f) => !f.fileKey.startsWith(PRIVATE_PREFIX));
    const other = priv.filter((f) => !CUSTOMER_FILE.test(f.fileKey));
    if (pub.length) await this.public_.delete(pub);
    if (other.length) await this.private_.delete(other);
    for (const f of priv)
      if (CUSTOMER_FILE.test(f.fileKey)) await this.deleteCustomerFile(f.fileKey);
  }

  getPresignedDownloadUrl(file: Key) {
    return this.for(file.fileKey).getPresignedDownloadUrl(file);
  }

  getPresignedUploadUrl(file: PresignedUpload) {
    return (isPrivateUpload(file) ? this.private_ : this.public_).getPresignedUploadUrl(
      baseName(file),
    );
  }

  getUploadStream(file: Parameters<FileService["getUploadStream"]>[0]) {
    return (isPrivateUpload(file) ? this.private_ : this.public_).getUploadStream(baseName(file));
  }

  getDownloadStream(file: Key) {
    return this.for(file.fileKey).getDownloadStream(file);
  }

  getAsBuffer(file: Key) {
    return this.for(file.fileKey).getAsBuffer(file);
  }
}

export default R2FileProviderService;
