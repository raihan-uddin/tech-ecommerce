import { connect } from "node:net";

/**
 * A request whose target is sent byte for byte (one byte per character): HTTP clients encode it
 * or refuse to send it. Answers the status and the body.
 */
export function rawRequest(
  baseURL: string,
  method: string,
  target: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; text: string }> {
  const { hostname, port, host } = new URL(baseURL);
  const lines = Object.entries({ host, connection: "close", "content-length": "0", ...headers });
  return new Promise((resolve, reject) => {
    let answer = "";
    const socket = connect(Number(port), hostname);
    socket.setTimeout(20_000, () => socket.destroy(new Error(`no answer to ${target}`)));
    socket.on("data", (d) => (answer += d.toString()));
    socket.on("error", reject);
    socket.on("end", () => {
      const [head, ...body] = answer.split("\r\n\r\n");
      resolve({ status: Number(head!.split(" ")[1]), text: body.join("\r\n\r\n") });
    });
    socket.write(
      Buffer.from(
        `${method} ${target} HTTP/1.1\r\n${lines.map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`,
        "latin1",
      ),
    );
  });
}
