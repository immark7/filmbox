/** A way to the network for ffmpeg. */

import { createServer, request } from "node:http";
import { type AddressInfo, connect } from "node:net";

/** Runs `work` with an environment in which ffmpeg can reach the network: ffmpeg-static's Linux build crashes when it
 *  looks up a host name itself, so a proxy that lives as long as `work` does that for it. */
export async function withLocalProxy<T>(work: (env: NodeJS.ProcessEnv) => Promise<T>): Promise<T> {
  if (process.env.http_proxy) return work({});
  const proxy = createServer((asked, reply) => {
    const { url = "", method, headers } = asked;
    const passed = request(url, { method, headers }, (got) =>
      got.pipe(reply.writeHead(got.statusCode ?? 502, got.headers)),
    );
    asked.pipe(passed.on("error", () => reply.destroy()));
  });
  proxy.on("connect", ({ url = "" }, client, head) => {
    const { hostname, port } = new URL(`https://${url}`);
    const site = connect(Number(port) || 443, hostname, () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      site.write(head);
      site.pipe(client).pipe(site);
    });
    site.on("error", () => client.destroy());
    client.on("error", () => site.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  try {
    return await work({ http_proxy: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` });
  } finally {
    proxy.close();
  }
}
