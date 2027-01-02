import { ApiError } from "./api-state.ts";
import { sessionEndedPath } from "./admin-fetch.ts";
import { maxBytesOf } from "./photos.ts";

/**
 * One photo to `POST /admin/uploads`, through the pass-through, as multipart (the only route it
 * forwards that way). XMLHttpRequest, not fetch: only it reports upload progress. Resolves with
 * the file's public URL; rejects with ApiError (status 0 is no answer).
 */
export function uploadPhoto(file: File, onProgress: (fraction: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/uploads");
    xhr.setRequestHeader("accept", "application/json");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0));
    xhr.ontimeout = () => reject(new ApiError(0));
    xhr.onload = () => {
      if (xhr.status === 401) {
        window.location.assign(sessionEndedPath(window.location.pathname + window.location.search));
        return reject(new ApiError(401));
      }
      if (xhr.status === 413) {
        return reject(new ApiError(413, null, null, maxBytesOf(xhr.responseText)));
      }
      if (xhr.status < 200 || xhr.status >= 300) return reject(new ApiError(xhr.status));
      try {
        const url = (JSON.parse(xhr.responseText) as { files?: { url?: unknown }[] }).files?.[0]
          ?.url;
        if (typeof url === "string" && url) return resolve(url);
      } catch {
        // Not the API's answer.
      }
      reject(new ApiError(503));
    };
    const body = new FormData();
    body.append("files", file, file.name);
    xhr.send(body);
  });
}
