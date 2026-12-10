import { loadConfig } from "./config";

export function start() {
  const config = loadConfig();
  return Bun.serve({
    hostname: config.host,
    port: config.port,
    fetch: () => new Response("ok"),
  });
}
