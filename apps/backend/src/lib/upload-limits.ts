// How large an uploaded file may be (issue 2337): one place for the server and the old admin.
// No imports here: the admin bundle uses this file too.

const MB = 1024 * 1024;

/** One image: a product photo, a library photo, a contact attachment. Both admins show "5 MB". */
export const MAX_IMAGE_BYTES = 5 * MB;
/** One PDF in the media library; also one product CSV for the import. */
export const MAX_DOCUMENT_BYTES = 10 * MB;
/** One request with several files (`POST /admin/uploads`, `POST /admin/media`). */
export const MAX_UPLOAD_REQUEST_BYTES = 20 * MB;
/** Room for a multipart body's boundaries and part headers on top of the files. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export const inMB = (bytes: number) => `${bytes / MB} MB`;
