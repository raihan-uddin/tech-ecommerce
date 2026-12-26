import { createHmac } from "node:crypto";

const PERIOD = 30_000;
/** Per secret: the 30-second step of the last code handed out. */
const handedOut = new Map<string, number>();

/**
 * The six digits an authenticator app shows for a base32 secret (RFC 6238): each call the next
 * code, never one handed out before. Medusa takes each code once, from the current 30 seconds or
 * the ones next to them, so a third code within 30 seconds waits for the app's next one.
 */
export function totp(secret: string) {
  const step = Math.max(Math.floor(Date.now() / PERIOD), (handedOut.get(secret) ?? -1) + 1);
  const wait = (step - 1) * PERIOD - Date.now();
  // Before the request that sends it, so nothing waits on the server meanwhile.
  if (wait > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait + 50);
  handedOut.set(secret, step);
  const bits = [...secret]
    .map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac.at(-1)! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
