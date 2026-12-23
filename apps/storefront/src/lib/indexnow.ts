// IndexNow key file (issue 523): the search engines fetch `/<key>.txt` to check that pings for
// this host come from its owner. The key is INDEXNOW_KEY, the same value as the backend's; unset
// (or not a valid key) = no file. Production hosts only, so staging can never verify.

const VALID = /^[A-Za-z0-9-]{8,128}$/;

/** The configured key, or null when IndexNow is off (unset or not a valid key). */
export function indexNowKey(key: string | undefined): string | null {
  const k = key?.trim();
  return k && VALID.test(k) ? k : null;
}

/** The key file's text when `pathname` is `/<key>.txt` for the configured key, else null. */
export function indexNowKeyFile(pathname: string, key: string | undefined): string | null {
  const k = indexNowKey(key);
  return k && pathname === `/${k}.txt` ? k : null;
}
