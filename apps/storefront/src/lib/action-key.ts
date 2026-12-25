/**
 * The build stops on a key that Next cannot use (issue 1847): Next itself only fails later, at the
 * first server action. Not set = Next makes a random key. The value is never in the message.
 */
export function checkActionKey(key: string | undefined): void {
  if (!key) return;
  const bytes = Buffer.from(key, "base64");
  if (bytes.toString("base64") === key && [16, 24, 32].includes(bytes.length)) return;
  throw new Error(
    "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY must be base64 of 16, 24 or 32 bytes. Make one with: openssl rand -base64 32",
  );
}
